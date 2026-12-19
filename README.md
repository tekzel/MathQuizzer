# MathQuizzer

A clean, mobile-friendly math quiz web app (PWA) built with plain HTML, CSS, and JavaScript.

## Features

- **Customizable Multiplication Ranges**: Independent min/max ranges for both multiplicands so you can drill specific times tables or practice broad ranges.
- **Uninterrupted Quiz Flow**: Type answers continuously with a live stopwatch timer; missed problems and full review appear at the end.
- **Weighted Scoring**: Scores combine accuracy, completion speed, and number of problems completed.
- **Player Tracking & Leaderboard**: Prompts for player name on startup and tracks each player's personal Top 3 scores plus an overall Leaderboard in `localStorage`.
- **Offline PWA Support**: Includes a web manifest and service worker for installing on Android and playing offline.

## Running Locally

Open `index.html` directly in a browser, or serve locally with Python to test PWA offline caching:

```fish
python3 -m http.server 8000 --directory /home/michael/Projects/MathQuizzer
```

Then visit `http://localhost:8000`.
