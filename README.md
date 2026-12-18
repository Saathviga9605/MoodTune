# MoodTune

**Affect-aware multimedia recommendation using facial expression dynamics and Q-learning**

MoodTune is the reference implementation of the paper:

> Saathviga B and Vasuki P, "Affect-Aware Multimedia Recommendation Using Facial Expression Dynamics and Q-Learning," in *Proc. 13th International Conference on Advanced Computing (ICoAC 2026)*, Chennai, India, 2026.

It is a real-time web app that reads the user's facial expression from a webcam, stabilizes it over time, and uses a tabular Q-learning agent to recommend songs and movies. The agent adapts within a session to the user's likes and dislikes, how long they engage with each item, and the change in expression observed after each recommendation.

> **A note on terms.** An expression is an observable signal, not a direct reading of emotion. Throughout this project, "emotion" or "affective state" means only the expression category produced by the recognizer.

---

## How it works

The system runs as a loop with five stages:

1. **Video capture:** frames from the webcam via OpenCV, processed in memory and never written to disk.
2. **Expression recognition:** faces are found with OpenCV's Haar cascade (MTCNN is disabled to avoid dependency conflicts). The pretrained CNN from the open-source [FER library](https://github.com/justinshenk/fer) (v22.5.1, trained on FER2013) classifies each face into seven classes: angry, disgust, fear, happy, sad, surprise and neutral.
3. **Temporal stabilization** (`cv/emotion_detector.py`):
   - exponential smoothing of each class score with decay (β = 0.72, d = 0.94);
   - frames with top probability below θ = 0.30, or with no face, are ignored: scores decay and the current label is kept;
   - hysteresis: the label changes only when a new class leads by δ = 0.15.
4. **Recommendation** (`rl/q_learning.py`): the state is (stabilized expression, content type ∈ {song, movie}), giving 14 states. The agent picks items ε-greedily and updates Q-values with the standard Q-learning rule.
5. **Reward** from the user's response:

   ```
   R = clip[-1,1]( 0.40·F + 0.20·E + 0.30·M + 0.10·C )
   ```

   | Signal | Meaning |
   |---|---|
   | F | Explicit feedback: +1 like, −1 dislike |
   | E | Engagement: min(time on card / 20 s, 1) |
   | M | Affective transition: a score for the change from the expression before to the one after, from a hand-set lookup table, with a valence difference for other pairs |
   | C | Completion: currently 1 for every interaction that ends with feedback |

   Each (expression, item, next expression) triple is also recorded in a transition log (`data/emotion_transitions.json`).

### Parameters

| Parameter | Symbol | Value |
|---|---|---|
| Smoothing coefficient | β | 0.72 |
| Decay factor | d | 0.94 |
| Hysteresis margin | δ | 0.15 |
| Confidence threshold | θ | 0.30 |
| Learning rate | α | 0.10 |
| Discount factor | γ | 0.90 |
| Exploration rate | ε | 0.20 |
| Reward weights | w_F, w_E, w_M, w_C | 0.40, 0.20, 0.30, 0.10 |
| Engagement saturation | | 20 s |
| Candidates per query | | 20 songs, 15 movies |
| Offline pool | | 70 songs, 28 movies |

---

## Results reported in the paper

| Measure | Result |
|---|---|
| Accuracy, FER2013 held-out set (7,178 images) | 74.6% |
| Macro F1-score | 0.71 |
| Mean inference latency (laptop CPU, no GPU) | 27.5 ms per frame (37.8 FPS) |
| Reduction in label switches per minute from stabilization | 10.1% |

**Positive feedback in a 25-participant within-subject study** (125 interactions per strategy, 95% Wilson intervals):

| Strategy | Positive feedback | 95% CI |
|---|---|---|
| Random | 41.6% | 33.3–50.4 |
| Static expression-to-content mapping | 58.4% | 49.6–66.7 |
| Standard Q-learning | 74.4% | 66.1–81.2 |
| **Proposed (transition-aware)** | **82.4%** | 74.8–88.1 |

The gain over standard Q-learning is indicative: the intervals overlap, so it needs confirming in a larger study. See the paper for the ablation study, the satisfaction ratings and the limitations.

Latency depends on hardware and library versions. The figures above were measured on an AMD Ryzen 7 PRO 5850U laptop with 16 GB RAM, Python 3.13, OpenCV 4.11, FER 22.5.1 and Flask 3.0.

---

## Tech stack

```text
Frontend:    HTML, CSS, JavaScript (vanilla)
Backend:     Python, Flask
Recognition: FER library (pretrained CNN on FER2013), OpenCV Haar cascade, TensorFlow
Learning:    tabular Q-learning (custom)
Content:     Spotify Web API, TMDB API, built-in offline pool
Storage:     local JSON files
```

## Project structure

```bash
MoodTune/
├── app.py                    # Flask backend and API routes
├── cv/emotion_detector.py    # Expression recognition and temporal stabilization
├── rl/q_learning.py          # Q-learning agent, multi-factor reward, transition log
├── config/
│   ├── api.py                # Spotify and TMDB clients with fallbacks
│   └── emotions.py           # Search queries, offline pool, mindfulness tips
├── templates/index.html
├── static/css/style.css
├── static/js/app.js          # Frontend logic, engagement timing
├── utils/helpers.py
├── evaluation_pipeline.py
└── data/                     # Q-table, reward history, transitions (created at run time)
```

---

## Quick start

Tested with Python 3.13 on Windows.

### 1. Install

```bash
git clone https://github.com/Saathviga9605/MoodTune.git
cd MoodTune
python -m venv .venv
.venv\Scripts\activate            # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
```

### 2. API keys (optional)

Without keys, MoodTune uses its built-in offline pool of 70 songs and 28 movies. To use live content, create a `.env` file:

```env
SPOTIPY_CLIENT_ID=your_spotify_client_id
SPOTIPY_CLIENT_SECRET=your_spotify_client_secret
TMDB_API_KEY=your_tmdb_api_key
SECRET_KEY=change_me
```

Keys are read from environment variables and never stored in the source code.

### 3. Run

```bash
python app.py
```

Open [http://localhost:5000](http://localhost:5000). When it starts, the terminal should show `✓ Emotion detector initialized successfully`.

---

## How to use

1. Click **Start Scan** and look at the camera. The expression is stabilized over 30 frames.
2. Respond to each song or movie:
   - `←` or `A`: dislike
   - `→` or `D`: like
3. The agent updates after every response and picks the next item. Items are not repeated until every candidate has been shown.
4. **Rescan** to start a fresh session.

---

## Privacy and responsible use

- Frames are processed in memory only. No images or video are stored.
- Only Q-values, reward history and transition counts are saved, locally in `data/`. Delete that folder to reset.
- Facial expressions are not reliable indicators of internal emotion. MoodTune must **not** be used for psychological assessment, hiring, surveillance or any high-stakes decision.
- Use it only with the user's informed consent, a visible indicator that the camera is on, and an easy way to switch it off.

---

## Troubleshooting

| Issue | Fix |
|---|---|
| `No module named 'moviepy.editor'` | `pip install "moviepy<2"` (the FER library needs moviepy 1.x) |
| `No module named 'pkg_resources'` | `pip install "setuptools<81"` |
| `No module named 'tensorflow'` | `pip install tensorflow` |
| Detector reports random emotions | Check the terminal for `✓ Emotion detector initialized successfully`. If it shows an initialization error, fix that first. |
| No camera | Close other apps using the webcam and allow camera access |
| Repeats | Delete `data/shown_history.json` |

---

## Citation

```bibtex
@inproceedings{saathviga2026affect,
  author    = {Saathviga B and Vasuki P},
  title     = {Affect-Aware Multimedia Recommendation Using Facial Expression Dynamics and Q-Learning},
  booktitle = {Proc. 13th International Conference on Advanced Computing (ICoAC 2026)},
  address   = {Chennai, India},
  year      = {2026}
}
```
