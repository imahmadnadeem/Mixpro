# MIX.PRO - Your Personal DJ Studio

MIX.PRO is a modern, high-performance web-based DJ studio and music streaming application. It features real-time search, high-density audio waveforms, and an interactive lyrics deck for seamless track navigation.

## 🚀 Features

- **YouTube Music Integration**: Search and stream tracks directly from YouTube Music.
- **Premium Waveform UI**: High-density 1,000-bar waveforms with pixel-perfect scrolling and playback tracking.
- **Interactive Lyrics Deck**: 
  - Complete vertical lyrics rendering for supported tracks.
  - **Scroll-to-Seek**: Click any lyric line to jump the track to that exact timing.
  - **Auto-Sync**: Smoothly follows the active line with centered highlighting.
  - **Focus Switching**: Click on any vinyl disc to sync the lyrics focus to that deck.
- **Dual Deck Mixer**: Independent playback, EQ controls (Low/Mid/High), and FX for two decks.
- **Precision Performance**: 60fps animations, glassmorphism design, and response-driven UI.

## 🛠️ Tech Stack

- **Frontend**: Vanilla JavaScript (ES6+), HTML5, CSS3, Vite.
- **Backend (Proxy)**: Node.js, Express, `youtubei.js`.
- **Audio**: Web Audio API.

## 🏁 Getting Started

### Prerequisites

- **Node.js**: v18 or higher recommended.
- **yt-dlp**: Installed and accessible in your PATH (used by the proxy for audio extraction).

### Installation

1. Clone the repository:
   ```bash
   git clone https://github.com/imahmadnadeem/Mixpro.git
   cd Mixpro
   ```

2. Install dependencies:
   ```bash
   npm install
   ```

### Running the Application

To run the studio, you need to start both the frontend and the proxy server.

1. **Start the Proxy Server (Port 3001)**:
   ```bash
   # This handles YouTube search, streaming, and lyrics
   npm run proxy
   ```

2. **Start the Frontend (Vite)**:
   ```bash
   # In a new terminal window
   npm run dev
   ```

3. Open your browser to `http://localhost:5173`.

## 🛡️ Security & Privacy

This project uses a local proxy server to handle YouTube streaming and lyrics fetching. No API keys are required for the core logic as it uses `youtubei.js` with local session generation.

## 📜 License

Distributed under the ISC License.

---
Created by [Ahmad Nadeem](https://ahmadnadeem.in/)
