# Sentiment Insights

A free, open-source Chrome extension that reads up to 500 comments on a YouTube video and labels each one positive, neutral or negative. Its panel shows the split, a mood score from 0 to 10, each month's share of each label, a word cloud and the first 25 comments with their labels. The model runs in a small Flask server on your own computer.

It is not on the Chrome Web Store. You build the model, start the server and load the extension yourself, then paste your own YouTube Data API key into the extension's settings.

MIT licence. Builds on MIT-licensed code by Bappy Ahmed.

> Tested on 2026-12-23 from a fresh clone on Windows 11 with Python 3.10.6: Install, Build the model, Start the server and Load the extension. The macOS and Linux commands were not tested.

## How it works

1. **Extension** (`yt-chrome-plugin-frontend/`, Manifest V3). On a video page it reads the video id and fetches comments through the YouTube Data API v3, 100 per request, stopping at 500. It draws the split, the mood score and the month-by-month rows itself.
2. **Local server** (`flask_api/main.py`, port 5000). The extension posts the comments to `/predict_with_timestamps` and `/generate_wordcloud`. The server cleans each comment, turns it into TF-IDF features, labels it with a LightGBM model and draws the word cloud in memory. It writes no files.
3. **Pipeline** (`dvc.yaml`). `data_ingestion` → `data_preprocessing` → `model_building` → `model_evaluation` → `model_registration`, driven by `params.yaml`.

Comments go from YouTube to your browser and from your browser to your own server. Nothing else receives them. Your API key stays in your browser and is sent only to Google.

## Install

You need Chrome, Python 3.10 and a YouTube Data API v3 key. Python 3.10 is the version the Dockerfile uses and the one this guide was tested with.

```sh
git clone https://github.com/abdulazizagie/MLOPS.git
cd MLOPS
python -m venv .venv
```

Activate it: `.venv\Scripts\activate` on Windows, `source .venv/bin/activate` on macOS or Linux. On Windows with several Pythons installed, create it with `py -3.10 -m venv .venv`.

```sh
pip install Flask==3.0.3 Flask-Cors==5.0.0 wordcloud==1.9.3 nltk==3.9.1 matplotlib==3.9.2 numpy==2.1.2 pandas==2.2.3 lightgbm==4.5.0 scikit-learn==1.7.2 PyYAML mlflow-skinny==2.17.0
python -m nltk.downloader stopwords wordnet
```

These are the packages the server and the model build need, at the versions pinned in `requirements.txt`:

- **scikit-learn** is missing from `requirements.txt`. Pin 1.7.2. LightGBM 4.5.0 passes an argument (`force_all_finite`) that scikit-learn 1.8 removed. Versions 1.6 and 1.7 only warn about it. On Python 3.11 or later, pip would otherwise install 1.8.
- **`mlflow-skinny`** is the light build of MLflow. `main.py` imports `mlflow` but does not use it when serving.
- **`requirements.txt` itself** also installs DVC with S3 support, boto3, the full MLflow and seaborn: several hundred MB that you need only to work on the pipeline.

### Build the model

From the repository root:

```sh
python src/data/data_ingestion.py
python src/data/data_preprocessing.py
python src/model/model_building.py
```

This downloads the training data (a public Reddit comment set), cleans it, and writes `tfidf_vectorizer.pkl` and `lgbm_model.pkl` to the repository root. After the download, cleaning and training take under a minute. Training is deterministic: rebuilding gives the same model and the same scores as in Evaluation below.

Expect some warnings. `nltk.downloader` prints a `RuntimeWarning` about `sys.modules`. The last step prints a scikit-learn `FutureWarning` about `force_all_finite` and many `[LightGBM] [Warning] No further splits` lines. None of them stops the build. The data, the model files and empty `*errors.log` files are all ignored by git.

With DVC installed, `dvc repro model_building` runs the same three steps. Don't run the full `dvc repro` unless you run your own MLflow server: the `model_evaluation` and `model_registration` stages send metrics and the model to an MLflow server at an address hard-coded in `src/model/`.

### Start the server

From the repository root, so `main.py` finds the two `.pkl` files:

```sh
flask --app flask_api/main.py run
```

It listens on `http://127.0.0.1:5000`, on this computer only. `GET /` returns "Welcome to our flask api". `python flask_api/main.py` also works, but it listens on every network address with Flask's debugger on (see Known issues).

### Load the extension

1. Go to `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select `yt-chrome-plugin-frontend/`. Chrome shows no permission warning for it. The extension can read a tab's address only after you click its button on that tab (`activeTab`), and it can reach only `localhost` and `www.googleapis.com`.
2. Create a YouTube Data API v3 key in Google Cloud console:
   - Under APIs & Services, Library, turn on YouTube Data API v3.
   - Under Credentials, choose Create credentials, then API key.
   - Limit the key to YouTube Data API v3, and don't add website restrictions: they would block the extension.
3. Open the extension's options (right-click its icon, then **Options**), paste the key and choose **Save key**. It is kept in this Chrome profile only (`chrome.storage.local`), is not synced, and is never shown again. **Remove key** deletes it.
4. Open a YouTube video, click the extension, and wait a few seconds for the panel.

If something is missing, the panel says so: no key saved, a key YouTube rejects, comments turned off for the video, or the local server not running.

## API

The extension uses `/predict_with_timestamps` and `/generate_wordcloud`; the other endpoints remain for other clients. All are `POST` with a JSON body. Labels are `1` (positive), `0` (neutral) and `-1` (negative). An empty input returns `400 {"error": "..."}`.

| Endpoint | Body | Returns |
|---|---|---|
| `/predict` | `{"comments": ["text", ...]}` | `[{"comment": "text", "sentiment": 1}, ...]` (sentiment as a number) |
| `/predict_with_timestamps` | `{"comments": [{"text": "...", "timestamp": "ISO 8601"}, ...]}` | `[{"comment", "sentiment", "timestamp"}, ...]` (sentiment as a string) |
| `/generate_chart` | `{"sentiment_counts": {"1": n, "0": n, "-1": n}}` | PNG pie chart |
| `/generate_wordcloud` | `{"comments": ["text", ...]}` | PNG word cloud: up to 40 words, horizontal, ink on paper |
| `/generate_trend_graph` | `{"sentiment_data": [{"timestamp": "...", "sentiment": 1}, ...]}` | PNG of each label's monthly share |

Example (macOS, Linux or Git Bash; in PowerShell use `curl.exe` and escape the inner quotes):

```sh
curl -X POST http://localhost:5000/predict \
  -H "Content-Type: application/json" \
  -d '{"comments": ["This video is awesome, I loved it", "Very bad explanation, poor video"]}'
```

Measured with Flask's test client: 2.5 ms median for 1 comment, 7.0 ms for 30.

## Evaluation

Measured by re-running the pipeline unchanged on 2026-12-07, and again on 2026-12-23 on Windows with Python 3.10 and scikit-learn 1.7.2, with the same result.

**Data.** A public Reddit comment dataset, not YouTube comments: 36,793 rows after cleaning (negative 8,250, neutral 12,772, positive 15,771), split into 29,434 for training and 7,359 for testing. No YouTube comments have been labelled for testing yet.

**Model.** TF-IDF with a 1,000-term vocabulary (`max_features: 1000`, single words and short phrases) feeding LightGBM.

| Metric | Value |
|---|---|
| Accuracy (test set) | 78.39% |
| Macro F1 | 0.766 |

| Class | Precision | Recall | F1 |
|---|---|---|---|
| Negative (−1) | 0.67 | 0.64 | 0.66 |
| Neutral (0) | 0.77 | 0.92 | 0.84 |
| Positive (1) | 0.86 | 0.75 | 0.80 |

Confusion matrix (rows: true label, columns: predicted):

| | Pred −1 | Pred 0 | Pred 1 |
|---|---|---|---|
| **True −1** (1,671) | 1,067 | 305 | 299 |
| **True 0** (2,587) | 132 | 2,387 | 68 |
| **True 1** (3,101) | 382 | 404 | 2,315 |

This matches the committed `confusion_matrix_Test Data.png`.

**Limits.**
- English only. The server keeps only the letters A to Z, digits and basic punctuation, so accented letters and other scripts are dropped before labelling and from the word cloud.
- Words outside the 1,000-term vocabulary are ignored. Common sentiment words such as "terrible", "awful", "disappointed", "fantastic" and "waste" are not in it.
- Weakest on negative comments: 64% recall.
- On 30 sample comments written for the landing page, the model agreed with a human reader 20 times; 6 of the 10 misses contained words outside the vocabulary.
- A 10,000-feature stacking experiment in the notebooks reached 87%. That is a notebook result, not the shipped pipeline.

## Known issues

Verified in the code as of 2026-12-23.

| Issue | Where | Recommended fix |
|---|---|---|
| A YouTube Data API key was committed in plain text in earlier versions of `popup.js` and is still in the git history | git history | The old key has been revoked. The extension now reads each person's own key from its options page |
| `python flask_api/main.py` runs with `debug=True` on `0.0.0.0`, which exposes the debugger to the network; CORS is open | `flask_api/main.py` | Start it with `flask --app flask_api/main.py run` (above) until the code binds to `127.0.0.1` with debug off; limit CORS to the extension |
| The Dockerfile runs `python app.py`, which does not exist | `Dockerfile` | Point it at `flask_api/main.py` |
| scikit-learn is not listed; LightGBM 4.5.0 uses an argument scikit-learn 1.8 removed, and pip picks 1.8 on Python 3.11 or later | `requirements.txt` | Add `scikit-learn==1.7.2`, or upgrade LightGBM |
| `requirements.txt` installs the whole MLOps toolchain (DVC with S3, boto3, MLflow, seaborn) just to run the local server | `requirements.txt` | Split it into server and development requirements |
| `max_features: 1000` leaves common sentiment words out | `params.yaml` | Raise it and rebuild the model |
| MLflow tags the Reddit data as "YouTube Comments" | `data_ingestion.py`, `model_evaluation.py` | Tag it as Reddit |
| `/generate_trend_graph` resamples with the deprecated `'M'` alias, so month-end labels look a month late. The extension no longer calls it | `flask_api/main.py` | Use `'ME'` or month-start |
| `mlflow` is imported but unused when serving | `flask_api/main.py` | Remove the import |
| Hard-coded MLflow EC2 hosts, a committed `myenv/`, and CI test and lint steps that only `echo` | various | Move hosts to config, remove `myenv/`, add real tests |

## Licence

MIT. See `LICENSE` (Copyright (c) 2025 Bappy Ahmed).
