// MoodTune frontend
// Talks to the Flask API in app.py. The UI accent follows the current
// expression through <body data-mood="...">.

const EXPRESSIONS = ['happy', 'sad', 'angry', 'fear', 'surprise', 'neutral', 'disgust'];

const MOODS = {
    happy:    { emoji: '😊', desc: 'Upbeat, light',        color: '#f5b83d' },
    sad:      { emoji: '😢', desc: 'Low, reflective',      color: '#5b8def' },
    angry:    { emoji: '😠', desc: 'Frustrated, tense',    color: '#ef5a5f' },
    fear:     { emoji: '😨', desc: 'Anxious, on edge',     color: '#a07cf5' },
    surprise: { emoji: '😲', desc: 'Caught off guard',     color: '#f2789f' },
    neutral:  { emoji: '😐', desc: 'Even, in between',     color: '#8fa3b8' },
    disgust:  { emoji: '🤢', desc: 'Put off, fed up',      color: '#6cc05a' },
    calm:     { emoji: '🫧', desc: '', color: '#8fa3b8' },
    relaxed:  { emoji: '😌', desc: '', color: '#8fa3b8' },
    stressed: { emoji: '😰', desc: '', color: '#a07cf5' },
};

const state = {
    currentView: 'home',
    emotion: null,
    confidence: 0,
    source: 'detected',
    songs: [],
    movies: [],
    mindfulness: [],
    currentSong: null,
    currentMovie: null,
    currentSongLoadedAt: 0,
    currentMovieLoadedAt: 0,
    stats: { total_interactions: 0, like_rate: 0 },
    analytics: {},
    detectionInterval: null,
    detecting: false,
};

const $ = id => document.getElementById(id);

const videoFeed = $('video-feed');
const moodDialog = $('mood-dialog');
const songCard = $('song-card');
const movieCard = $('movie-card');

// ---------------------------------------------------------------- helpers
const clamp01 = v => Math.max(0, Math.min(1, Number(v) || 0));
const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
const moodColor = e => (MOODS[e] || MOODS.neutral).color;

function setMood(emotion) {
    document.body.dataset.mood = EXPRESSIONS.includes(emotion) ? emotion : 'neutral';
}

function showView(name) {
    ['home', 'scanning', 'results'].forEach(v => $(`${v}-view`).classList.toggle('active', v === name));
    state.currentView = name;
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function hashHue(text) {
    let h = 0;
    for (const ch of String(text)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return h;
}

function setCover(el, imageUrl, seed, glyph) {
    el.innerHTML = '';
    if (imageUrl) {
        const img = document.createElement('img');
        img.src = imageUrl;
        img.alt = '';
        img.onerror = () => setCover(el, null, seed, glyph);
        el.appendChild(img);
        return;
    }
    const palette = EXPRESSIONS.filter(e => e !== 'neutral').map(e => MOODS[e].color);
    const h = hashHue(seed);
    el.style.setProperty('--c1', palette[h % palette.length]);
    el.style.setProperty('--c2', palette[(h >> 3) % palette.length]);
    const span = document.createElement('span');
    span.className = 'cover-glyph';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = glyph;
    el.appendChild(span);
}

// ---------------------------------------------------------------- scanning
function renderScoreBars(scores = {}) {
    const box = $('live-confidence-bars');
    const lead = EXPRESSIONS.reduce((a, b) => ((scores[b] || 0) > (scores[a] || 0) ? b : a), EXPRESSIONS[0]);
    box.innerHTML = '';
    EXPRESSIONS.forEach(e => {
        const v = clamp01(scores[e]);
        const row = document.createElement('div');
        row.className = 'score-row' + (v > 0 && e === lead ? ' lead' : '');
        row.innerHTML = `
            <span class="name">${e}</span>
            <div class="track"><div class="fill" style="width:${v * 100}%; --c:${moodColor(e)}"></div></div>
            <span class="val">${Math.round(v * 100)}%</span>`;
        box.appendChild(row);
    });
}

function renderLiveAffect(d) {
    $('live-raw-emotion').textContent = d.raw_emotion ? cap(d.raw_emotion) : 'Waiting…';
    $('live-raw-confidence').textContent = `${Math.round((d.raw_confidence || 0) * 100)}% confidence`;
    const stable = d.stabilized_emotion || d.emotion;
    $('live-stable-emotion').textContent = stable ? cap(stable) : 'Waiting…';
    $('live-stable-confidence').textContent = `${Math.round((d.stabilized_confidence || d.confidence || 0) * 100)}% score`;
    $('live-latency').textContent = `${Math.round(d.latency_ms || 0)} ms / frame`;
    if (stable) setMood(stable);
    renderScoreBars(d.emotion_scores || {});
}

function showCameraError(message) {
    $('camera-error-text').textContent = message;
    $('camera-error').hidden = false;
    $('scan-hint').textContent = 'You can still continue by choosing your mood manually.';
    document.querySelector('.scan-line').style.display = 'none';
    videoFeed.removeAttribute('src');
    $('video-placeholder').textContent = 'Camera off';
    document.querySelector('.video-badge').hidden = true;
}

function resetScanUI() {
    $('camera-error').hidden = true;
    $('scan-hint').textContent = 'Face the camera in good light and hold still for a moment.';
    document.querySelector('.scan-line').style.display = '';
    $('video-placeholder').textContent = 'Starting camera…';
    document.querySelector('.video-badge').hidden = false;
    $('progress-bar').style.width = '0%';
    $('progress-frames').textContent = '0';
    $('progress-percent').textContent = '0';
    renderLiveAffect({});
}

async function handleStartScan() {
    setMood('neutral');
    resetScanUI();
    showView('scanning');
    state.detecting = true;
    try {
        await fetch('/api/start-detection', { method: 'POST' });
    } catch {
        showCameraError('Could not reach the MoodTune server. Is app.py still running?');
        return;
    }
    videoFeed.src = '/video_feed?' + Date.now();
    clearInterval(state.detectionInterval);
    state.detectionInterval = setInterval(checkDetectionStatus, 350);
}

async function stopDetection() {
    clearInterval(state.detectionInterval);
    state.detectionInterval = null;
    if (!state.detecting) return;
    state.detecting = false;
    videoFeed.removeAttribute('src');
    try { await fetch('/api/stop-detection', { method: 'POST' }); } catch { /* server gone */ }
}

async function checkDetectionStatus() {
    try {
        const res = await fetch('/api/get-detection-status');
        const d = await res.json();
        const pct = Math.round(d.progress || (d.complete ? 100 : 0));
        $('progress-frames').textContent = d.frame_count || 0;
        $('progress-percent').textContent = pct;
        $('progress-bar').style.width = `${pct}%`;
        renderLiveAffect(d);

        if (d.camera_error) {
            showCameraError(d.camera_error);
            await stopDetection();
            return;
        }

        if (d.complete) {
            await stopDetection();
            state.emotion = d.stabilized_emotion || d.emotion || 'neutral';
            state.confidence = d.stabilized_confidence || d.confidence || 0;
            state.source = 'detected';
            await getRecommendations(state.emotion);
        }
    } catch (err) {
        console.error('Detection status error:', err);
    }
}

// ---------------------------------------------------------------- mood picker
function buildMoodGrid() {
    const grid = $('mood-grid');
    grid.innerHTML = '';
    EXPRESSIONS.forEach(e => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'mood-tile';
        b.style.setProperty('--c', MOODS[e].color);
        b.innerHTML = `<span class="em" aria-hidden="true">${MOODS[e].emoji}</span><span class="nm">${e}</span><span class="ds">${MOODS[e].desc}</span>`;
        b.addEventListener('click', () => chooseMood(e));
        grid.appendChild(b);
    });
}

function openMoodPicker() {
    if (typeof moodDialog.showModal === 'function') moodDialog.showModal();
    else moodDialog.setAttribute('open', '');
}

async function chooseMood(emotion) {
    moodDialog.close();
    await stopDetection();
    try { await fetch('/api/reset-session', { method: 'POST' }); } catch { /* ignore */ }
    state.emotion = emotion;
    state.confidence = null;
    state.source = 'manual';
    await getRecommendations(emotion);
}

// ---------------------------------------------------------------- results
async function getRecommendations(emotion) {
    try {
        const res = await fetch('/api/get-recommendations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ emotion }),
        });
        const d = await res.json();
        if (!d.success) throw new Error(d.error || 'No recommendations');

        state.songs = d.songs || [];
        state.movies = d.movies || [];
        state.mindfulness = d.mindfulness || [];
        state.stats = d.rl_stats || state.stats;
        state.analytics = d.analytics || state.analytics;

        setMood(emotion);
        updateEmotionDisplay();
        updateStats(state.stats);
        renderMindfulness();
        renderAnalytics(state.analytics);
        loadFirst('song');
        loadFirst('movie');
        selectTab('songs');
        showView('results');
    } catch (err) {
        console.error('Failed to get recommendations:', err);
        alert('Could not load recommendations. Please try again.');
        showView('home');
    }
}

function updateEmotionDisplay() {
    const e = state.emotion || 'neutral';
    $('emotion-emoji').textContent = (MOODS[e] || MOODS.neutral).emoji;
    $('emotion-name').textContent = cap(e);
    if (state.source === 'manual') {
        $('mood-source').textContent = 'Chosen by you';
        $('mood-conf-line').textContent = 'Set manually · the agent still learns from your responses';
    } else {
        $('mood-source').textContent = 'Detected expression';
        $('mood-conf-line').innerHTML = `<span id="confidence-value">${Math.round((state.confidence || 0) * 100)}</span>% stabilized score`;
    }
}

function updateStats(stats = {}) {
    $('total-interactions').textContent = stats.total_interactions || 0;
    $('like-rate').textContent = `${stats.like_rate || 0}%`;
    $('avg-reward').textContent = Number(stats.average_reward || 0).toFixed(3);
    $('success-rate').textContent = `${Math.round(stats.success_rate || 0)}%`;
    $('improvement-rate').textContent = `${Math.round(stats.emotional_improvement_percentage || 0)}%`;
    $('convergence-score').textContent = Number(stats.convergence_score || 0).toFixed(3);
}

function renderAnalytics(a = {}) {
    // reward per interaction, centred on 0
    const spark = $('reward-trend-chart');
    const rewards = (a.reward_trend || []).slice(-24);
    spark.innerHTML = rewards.length ? '' : '<span class="empty">Like or skip a few items to see rewards.</span>';
    rewards.forEach(v => {
        const bar = document.createElement('div');
        bar.className = 'spark-bar' + (v < 0 ? ' neg' : '');
        bar.style.height = `${Math.max(6, clamp01((Number(v) + 1) / 2) * 100)}%`;
        bar.title = `Reward ${Number(v).toFixed(3)}`;
        spark.appendChild(bar);
    });

    // transitions
    const chips = $('emotion-trajectory');
    const events = (a.transition_events || []).slice(-14);
    chips.innerHTML = events.length ? '' : '<span class="empty">No transitions recorded yet.</span>';
    events.forEach(ev => {
        const from = ev.previous_emotion || ev.raw_emotion || 'start';
        const to = ev.stabilized_emotion || ev.next_emotion || 'neutral';
        const chip = document.createElement('span');
        chip.className = 'chip';
        chip.innerHTML = `${from} → <b style="--c:${moodColor(to)}">${to}</b>`;
        chips.appendChild(chip);
    });

    // heatmap
    const heat = $('transition-heatmap');
    const m = a.transition_summary || {};
    let max = 0;
    EXPRESSIONS.forEach(r => EXPRESSIONS.forEach(c => { max = Math.max(max, (m[r] || {})[c] || 0); }));
    const short = e => e.slice(0, 3);
    let html = '<span></span>' + EXPRESSIONS.map(e => `<span class="hl" title="${e}">${short(e)}</span>`).join('');
    EXPRESSIONS.forEach(r => {
        html += `<span class="hl row">${r}</span>`;
        EXPRESSIONS.forEach(c => {
            const v = (m[r] || {})[c] || 0;
            html += `<div class="cell${v ? '' : ' zero'}" style="--v:${max ? v / max : 0}" title="${r} → ${c}: ${v}">${v}</div>`;
        });
    });
    heat.innerHTML = html;

    // distribution
    const dist = $('emotion-distribution');
    const dd = a.emotion_distribution || {};
    const dmax = Math.max(1, ...EXPRESSIONS.map(e => Number(dd[e] || 0)));
    dist.innerHTML = '';
    EXPRESSIONS.forEach(e => {
        const v = Number(dd[e] || 0);
        const row = document.createElement('div');
        row.className = 'dist-row';
        row.innerHTML = `<span>${e}</span><div class="track"><div class="fill" style="width:${(v / dmax) * 100}%; --c:${moodColor(e)}"></div></div><strong>${v}</strong>`;
        dist.appendChild(row);
    });
}

function renderMindfulness() {
    const list = $('mindfulness-list');
    list.innerHTML = '';
    if (!state.mindfulness.length) {
        list.innerHTML = '<p class="empty">No tips for this mood yet.</p>';
        return;
    }
    state.mindfulness.forEach((tip, i) => {
        const item = document.createElement('div');
        item.className = 'tip';
        const num = document.createElement('span');
        num.className = 'tip-num';
        num.textContent = i + 1;
        const p = document.createElement('p');
        p.textContent = tip;
        item.append(num, p);
        list.appendChild(item);
    });
}

// ---------------------------------------------------------------- cards
function loadFirst(kind) {
    if (kind === 'song' && state.songs.length) { state.currentSong = state.songs[0]; updateSongCard(); }
    if (kind === 'movie' && state.movies.length) { state.currentMovie = state.movies[0]; updateMovieCard(); }
}

function updateSongCard() {
    const s = state.currentSong;
    if (!s) return;
    $('song-title').textContent = s.title;
    $('song-artist').textContent = s.artist;
    $('song-album').textContent = s.album;
    const link = $('song-link');
    if (s.spotify_url) { link.href = s.spotify_url; link.hidden = false; } else { link.hidden = true; }
    setCover($('song-cover'), s.image, s.title + s.artist, '♪');
    state.currentSongLoadedAt = Date.now();
}

function updateMovieCard() {
    const m = state.currentMovie;
    if (!m) return;
    $('movie-title').textContent = m.title;
    $('movie-year').textContent = [m.year, m.rating ? `★ ${Number(m.rating).toFixed(1)}` : ''].filter(Boolean).join('  ·  ');
    $('movie-overview').textContent = m.overview || 'No overview available.';
    const poster = m.poster_path && m.poster_path.startsWith('/') ? `https://image.tmdb.org/t/p/w500${m.poster_path}` : m.poster_path;
    setCover($('movie-cover'), poster, m.title, '▶');
    state.currentMovieLoadedAt = Date.now();
}

const engagement = loadedAt => (loadedAt ? clamp01((Date.now() - loadedAt) / 1000 / 20) : 0);
const wait = ms => new Promise(r => setTimeout(r, ms));

async function sendFeedback(kind, liked) {
    const isSong = kind === 'song';
    const item = isSong ? state.currentSong : state.currentMovie;
    if (!item) return;

    const card = isSong ? songCard : movieCard;
    const likeBtn = $(isSong ? 'song-like-btn' : 'movie-like-btn');
    const passBtn = $(isSong ? 'song-dislike-btn' : 'movie-dislike-btn');
    const stamp = $(isSong ? (liked ? 'song-love-indicator' : 'song-pass-indicator')
                           : (liked ? 'movie-love-indicator' : 'movie-pass-indicator'));
    if (likeBtn.disabled) return;
    likeBtn.disabled = passBtn.disabled = true;

    stamp.classList.add('show');
    const engagementScore = engagement(isSong ? state.currentSongLoadedAt : state.currentMovieLoadedAt);

    try {
        const body = {
            emotion: state.emotion,
            liked,
            engagement_score: engagementScore,
            completion_score: 1,
            mood_improvement_score: 0,
        };
        if (isSong) body.song_id = item.id; else body.movie_title = item.title;

        const res = await fetch(isSong ? '/api/feedback-song' : '/api/feedback-movie', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        const d = await res.json();

        await wait(350);
        card.classList.add(liked ? 'swiping-right' : 'swiping-left');
        await wait(380);

        const next = isSong ? d.next_song : d.next_movie;
        if (d.success && next) {
            if (isSong) { state.currentSong = next; updateSongCard(); }
            else { state.currentMovie = next; updateMovieCard(); }
            updateStats(d.rl_stats);
            if (d.analytics) { state.analytics = d.analytics; renderAnalytics(d.analytics); }
        } else {
            const list = isSong ? state.songs : state.movies;
            const key = isSong ? 'id' : 'title';
            const i = list.findIndex(x => x[key] === item[key]);
            const nxt = list[(i + 1) % list.length];
            if (isSong) { state.currentSong = nxt; updateSongCard(); } else { state.currentMovie = nxt; updateMovieCard(); }
        }
    } catch (err) {
        console.error('Feedback failed:', err);
    } finally {
        stamp.classList.remove('show');
        card.classList.remove('swiping-left', 'swiping-right');
        likeBtn.disabled = passBtn.disabled = false;
    }
}

// ---------------------------------------------------------------- tabs, reset
function selectTab(name) {
    document.querySelectorAll('.tab').forEach(t => {
        const on = t.dataset.tab === name;
        t.classList.toggle('active', on);
        t.setAttribute('aria-selected', on);
    });
    document.querySelectorAll('.tab-content').forEach(p => p.classList.toggle('active', p.id === `${name}-tab`));
}

async function goHome() {
    await stopDetection();
    try { await fetch('/api/reset-session', { method: 'POST' }); } catch { /* ignore */ }
    Object.assign(state, { emotion: null, confidence: 0, songs: [], movies: [], currentSong: null, currentMovie: null, analytics: {} });
    setMood('neutral');
    showView('home');
}

// ---------------------------------------------------------------- wiring
$('start-scan-btn').addEventListener('click', handleStartScan);
$('reset-btn').addEventListener('click', handleStartScan);
$('cancel-scan-btn').addEventListener('click', goHome);
$('brand-home').addEventListener('click', goHome);
document.querySelectorAll('.open-mood-picker').forEach(b => b.addEventListener('click', openMoodPicker));
document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => selectTab(t.dataset.tab)));
$('song-like-btn').addEventListener('click', () => sendFeedback('song', true));
$('song-dislike-btn').addEventListener('click', () => sendFeedback('song', false));
$('movie-like-btn').addEventListener('click', () => sendFeedback('movie', true));
$('movie-dislike-btn').addEventListener('click', () => sendFeedback('movie', false));

videoFeed.addEventListener('error', () => {
    if (state.detecting && videoFeed.getAttribute('src')) showCameraError('The video stream could not be loaded.');
});

document.addEventListener('keydown', e => {
    if (state.currentView !== 'results' || moodDialog.open) return;
    const tab = document.querySelector('.tab.active')?.dataset.tab;
    if (tab !== 'songs' && tab !== 'movies') return;
    const kind = tab === 'songs' ? 'song' : 'movie';
    if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'a') sendFeedback(kind, false);
    if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'd') sendFeedback(kind, true);
});

document.addEventListener('DOMContentLoaded', () => {
    buildMoodGrid();
    renderScoreBars({});
    setMood('neutral');
    showView('home');
});
