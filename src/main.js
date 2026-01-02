class Deck {
    constructor(deckId, audioUrl, color, sharedContext) {
        this.deckId = deckId;
        this.color = color;
        this.audioContext = sharedContext;
        this.audioElement = new Audio(audioUrl);
        this.audioElement.crossOrigin = "anonymous";
        this.source = this.audioContext.createMediaElementSource(this.audioElement);

        // Audio Processing Chain
        this.gainNode = this.audioContext.createGain();
        this.lowFilter = this.audioContext.createBiquadFilter();
        this.midFilter = this.audioContext.createBiquadFilter();
        this.highFilter = this.audioContext.createBiquadFilter();

        // Effects
        this.echoNode = this.audioContext.createDelay(1.0);
        this.echoGain = this.audioContext.createGain();
        this.echoGain.gain.value = 0;

        // EQ Config
        this.lowFilter.type = 'lowshelf'; this.lowFilter.frequency.value = 320;
        this.midFilter.type = 'peaking'; this.midFilter.frequency.value = 1000; this.midFilter.Q.value = 1;
        this.highFilter.type = 'highshelf'; this.highFilter.frequency.value = 3200;

        // Routing
        this.source.connect(this.lowFilter);
        this.lowFilter.connect(this.midFilter);
        this.midFilter.connect(this.highFilter);
        this.highFilter.connect(this.gainNode);

        // Parallel Echo
        this.highFilter.connect(this.echoNode);
        this.echoNode.connect(this.echoGain);
        this.echoGain.connect(this.gainNode);

        // Real-time Visualizer
        this.analyser = this.audioContext.createAnalyser();
        this.analyser.fftSize = 256;
        this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
        this.gainNode.connect(this.analyser);

        this.isPlaying = false;
        this.cues = {};
        this.bpm = 120;
        this.isScanning = false;
        this.filterType = 'lowpass';

        // Gain state for mixer compounding
        this.verticalGain = 0.8;
        this.crossGain = 0.707;

        // UI
        this.elements = {
            playBtn: document.getElementById(`play-${deckId}`),
            pauseBtn: document.getElementById(`pause-${deckId}`),
            title: document.getElementById(`title-${deckId}`),
            time: document.getElementById(`time-${deckId}`),
            remain: document.getElementById(`remain-${deckId}`),
            waveform: document.getElementById(`waveform-${deckId}`),
            vinyl: document.getElementById(`vinyl-wrapper-${deckId}`),
            toneArm: document.getElementById(`tone-arm-${deckId}`),
            fileBtn: document.getElementById(`load-file-${deckId}`),
            fileInput: document.getElementById(`file-input-${deckId}`),
        };

        this.setupListeners();
        this.currentLyricIndex = null;
        this.mixer = null; // Will be set by Mixer
        this.updateInterval = setInterval(() => this.updateUI(), 30); // Faster update
    }

    setupListeners() {
        this.elements.playBtn.addEventListener('click', () => this.play());
        this.elements.pauseBtn.addEventListener('click', () => this.pause());

        this.elements.fileBtn?.addEventListener('click', () => this.elements.fileInput.click());
        this.elements.fileInput?.addEventListener('change', (e) => this.handleFileSelect(e));

        document.querySelectorAll(`.cue-btn[data-deck="${this.deckId}"]`).forEach(btn => {
            btn.addEventListener('click', () => {
                const id = btn.dataset.cue;
                if (btn.classList.contains('active-cue')) {
                    this.gotoCue(id);
                } else {
                    this.setCue(id, btn);
                }
            });
        });

        document.querySelectorAll(`.fx-btn[data-deck="${this.deckId}"]`).forEach(btn => {
            btn.addEventListener('click', () => this.toggleFX(btn.dataset.fx, btn));
        });

        document.getElementById(`sync-${this.deckId}`)?.addEventListener('click', () => {
            this.sync();
        });
    }

    handleFileSelect(e) {
        const file = e.target.files[0];
        if (!file) return;
        const url = URL.createObjectURL(file);
        this.loadTrack(url, file.name.replace(/\.[^/.]+$/, ""));
    }

    async loadTrack(url, title, isYouTube = false, ytId = null, autoPlay = true, attempt = 1) {
        const MAX_RETRIES = 3;
        this.pause();

        const statusPrefix = attempt > 1 ? `[Retry ${attempt}/${MAX_RETRIES}] ` : '';
        this.elements.title.innerHTML = `<span class="animate-pulse text-${this.deckId === 'a' ? 'deck-a' : 'deck-b'}">${statusPrefix}LOADING...</span>`;
        console.log(`[DECK ${this.deckId.toUpperCase()}] ${statusPrefix}Loading: ${title}`);

        const proxyHost = window.location.hostname || 'localhost';
        const targetUrl = isYouTube ? `http://${proxyHost}:3001/stream?id=${ytId}` : url;

        // Set source
        this.audioElement.src = targetUrl;
        this.audioElement.load();

        // Reset Cues
        this.cues = {};
        document.querySelectorAll(`.cue-btn[data-deck="${this.deckId}"]`).forEach(b => {
            b.classList.remove('active-cue', 'bg-deck-a', 'bg-deck-b', 'text-black');
        });

        if (isYouTube && ytId && attempt === 1) {
            if (this.mixer) {
                this.mixer.activeLyricsDeck = this;
                // Highlight the disc to show focus
                document.getElementById('disc-a').classList.toggle('ring-4', this.deckId === 'a');
                document.getElementById('disc-a').classList.toggle('ring-primary/50', this.deckId === 'a');
                document.getElementById('disc-b').classList.toggle('ring-4', this.deckId === 'b');
                document.getElementById('disc-b').classList.toggle('ring-primary/50', this.deckId === 'b');
            }
            this.fetchLyrics(ytId);
        }

        // Handle Success
        this.audioElement.oncanplay = () => {
            this.elements.title.textContent = title;
            this.audioElement.oncanplay = null;
            this.audioElement.onerror = null;

            // Start BPM Scan
            this.scanBPM();

            if (isYouTube) this.generateMockWaveform();
            else this.generateWaveform(targetUrl);

            if (autoPlay) this.play();
        };

        // Handle Error with Exponential Backoff
        this.audioElement.onerror = async () => {
            if (isYouTube && attempt < MAX_RETRIES) {
                const delay = Math.pow(2, attempt) * 1000;
                console.warn(`[DECK ${this.deckId.toUpperCase()}] Load failed, retrying in ${delay / 1000}s...`);
                this.elements.title.textContent = `Retrying in ${delay / 1000}s...`;

                await new Promise(r => setTimeout(r, delay));
                return this.loadTrack(url, title, isYouTube, ytId, autoPlay, attempt + 1);
            } else {
                console.error(`[DECK ${this.deckId.toUpperCase()}] Audio Error after ${attempt} attempts`);
                this.elements.title.textContent = "Error Loading Track";
                this.audioElement.onerror = null;
            }
        };
    }

    async generateWaveform(url) {
        try {
            const response = await fetch(url);
            const arrayBuffer = await response.arrayBuffer();
            const audioBuffer = await this.audioContext.decodeAudioData(arrayBuffer);
            this.drawRealWaveform(audioBuffer);
        } catch (err) {
            this.generateMockWaveform();
        }
    }

    async scanBPM() {
        this.isScanning = true;
        this.elements.waveform.classList.add('scanning-bpm');
        // Simple Transient-based Peak Detection Mock
        await new Promise(r => setTimeout(r, 2000));

        this.bpm = 115 + Math.random() * 20;
        console.log(`[DECK ${this.deckId.toUpperCase()}] BPM Detected: ${this.bpm.toFixed(2)}`);

        this.isScanning = false;
        this.elements.waveform.classList.remove('scanning-bpm');

        // Update display and master if this is active
        const masterDisplay = document.getElementById('bpm-display');
        if (this.deckId === 'a' || masterDisplay.textContent === '120.00') {
            masterDisplay.textContent = this.bpm.toFixed(2);
        }
    }

    async fetchLyrics(id) {
        try {
            const panel = document.getElementById('lyrics-panel');
            if (panel && this.mixer && this.mixer.activeLyricsDeck === this) {
                panel.innerHTML = '<div class="flex flex-col items-center gap-2"><div class="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin"></div><p class="text-white/40 text-[10px] uppercase tracking-widest font-bold">Fetching Lyrics...</p></div>';
            }

            const proxyHost = window.location.hostname || 'localhost';
            const response = await fetch(`http://${proxyHost}:3001/lyrics?id=${id}`);
            const subtitles = await response.json();
            this.subtitles = subtitles;
            console.log("Lyrics loaded for", id);

            // If this is the active deck, render immediately
            if (this.mixer && this.mixer.activeLyricsDeck === this) {
                this.renderLyrics();
            }
        } catch (err) {
            console.warn("Could not fetch lyrics", err);
        }
    }

    renderLyrics() {
        const panel = document.getElementById('lyrics-panel');
        if (!panel || !this.subtitles) return;

        if (this.subtitles.length > 0) {
            panel.innerHTML = this.subtitles.map((s, idx) => `
                <div class="lyric-line inactive text-center px-4 py-2 text-white/40 text-lg font-medium transition-all duration-500 hover:text-white" 
                        data-start="${s.start}" 
                        data-index="${idx}"
                        id="lyric-${this.deckId}-${idx}">
                    ${s.text}
                </div>
            `).join('');

            // Add click listeners for seeking
            panel.querySelectorAll('.lyric-line').forEach(el => {
                el.addEventListener('click', () => {
                    const startTime = parseFloat(el.dataset.start);
                    this.audioElement.currentTime = startTime;
                    if (!this.isPlaying) this.play();
                });
            });

            // Trigger a sync to highlight current line
            this.currentLyricIndex = null;
            this.syncLyrics(this.audioElement.currentTime);
        } else {
            panel.innerHTML = '<p class="text-white/10 text-[10px] uppercase tracking-widest italic">No Lyrics Available</p>';
        }
    }

    syncLyrics(time) {
        const panel = document.getElementById('lyrics-panel');
        if (!panel || !this.subtitles || this.subtitles.length === 0) return;

        // ONLY sync if this deck is the active owner of the panel
        if (this.mixer && this.mixer.activeLyricsDeck !== this) return;

        // Find current subtitle index
        const index = this.subtitles.findIndex(s => time >= s.start && time <= (s.start + s.duration + 0.5));

        if (index !== -1) {
            if (this.currentLyricIndex !== index) {
                this.currentLyricIndex = index;

                // Update UI classes
                const allLines = panel.querySelectorAll('.lyric-line');
                allLines.forEach((line, i) => {
                    if (i === index) {
                        line.classList.remove('inactive');
                        line.classList.add('active');
                        // Scroll active line to center
                        line.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    } else {
                        line.classList.add('inactive');
                        line.classList.remove('active');
                    }
                });
            }
        }
    }
    sync() {
        const masterBPM = parseFloat(document.getElementById('bpm-display').textContent);
        if (this.bpm && masterBPM) {
            const ratio = masterBPM / this.bpm;
            this.audioElement.playbackRate = ratio;
            console.log(`[DECK ${this.deckId.toUpperCase()}] Synced at ${ratio.toFixed(2)}x pitch`);

            const btn = document.getElementById(`sync-${this.deckId}`);
            btn.classList.add('bg-primary', 'text-white', 'shadow-[0_0_15px_rgba(140,43,238,0.5)]');
            setTimeout(() => btn.classList.remove('bg-primary', 'text-white', 'shadow-[0_0_15px_rgba(140,43,238,0.5)]'), 1500);
        }
    }

    setEQ(band, value) {
        // value 0 to 1, centered at 0.5
        const gain = (value - 0.5) * 40; // -20dB to +20dB
        if (band === 'low') this.lowFilter.gain.setTargetAtTime(gain, this.audioContext.currentTime, 0.1);
        if (band === 'mid') this.midFilter.gain.setTargetAtTime(gain, this.audioContext.currentTime, 0.1);
        if (band === 'high') this.highFilter.gain.setTargetAtTime(gain, this.audioContext.currentTime, 0.1);
    }

    drawRealWaveform(audioBuffer) {
        const data = audioBuffer.getChannelData(0);
        const barCount = 1000; // Super dense for premium feel
        const step = Math.ceil(data.length / barCount);
        this.elements.waveform.innerHTML = '';
        this.elements.waveform.style.width = '300%'; // Wider for longer scroll window
        this.elements.waveform.style.justifyContent = 'space-between';

        for (let i = 0; i < barCount; i++) {
            let max = 0;
            for (let j = 0; j < step; j++) {
                const val = Math.abs(data[i * step + j] || 0);
                if (val > max) max = val;
            }
            const h = Math.max(4, max * 90);
            const bar = document.createElement('div');
            bar.className = `w-[2px] rounded-full ${this.deckId === 'a' ? 'bg-deck-a' : 'bg-deck-b'} opacity-40 shrink-0 transition-all duration-300`;
            bar.style.height = `${h}%`;
            this.elements.waveform.appendChild(bar);
        }
    }

    generateMockWaveform() {
        this.elements.waveform.innerHTML = '';
        const barCount = 1000;
        this.elements.waveform.style.width = '300%';
        this.elements.waveform.style.justifyContent = 'space-between';
        for (let i = 0; i < barCount; i++) {
            const h = 5 + Math.random() * 60;
            const bar = document.createElement('div');
            bar.className = `w-[2px] rounded-full ${this.deckId === 'a' ? 'bg-deck-a' : 'bg-deck-b'} opacity-30 shrink-0`;
            bar.style.height = `${h}%`;
            this.elements.waveform.appendChild(bar);
        }
    }

    play() {
        this.audioContext.resume();
        this.audioElement.play().catch(e => console.error("Playback failed", e));
        this.isPlaying = true;
        this.elements.playBtn.classList.add('hidden');
        this.elements.pauseBtn.classList.remove('hidden');
        this.elements.vinyl.classList.add('vinyl-active');
    }

    pause() {
        this.audioElement.pause();
        this.isPlaying = false;
        this.elements.playBtn.classList.remove('hidden');
        this.elements.pauseBtn.classList.add('hidden');
        this.elements.vinyl.classList.remove('vinyl-active');
        if (this.elements.toneArm) this.elements.toneArm.style.transform = `rotate(0deg)`;
    }

    setCue(id, btn) {
        this.cues[id] = this.audioElement.currentTime;
        btn.classList.add('active-cue', this.deckId === 'a' ? 'bg-deck-a' : 'bg-deck-b', 'text-black');
    }

    gotoCue(id) {
        if (this.cues[id] !== undefined) {
            this.audioElement.currentTime = this.cues[id];
            if (!this.isPlaying) this.play();
        }
    }

    toggleFX(type, btn) {
        if (type === 'echo') {
            btn.classList.toggle('active-fx');
            const active = btn.classList.contains('active-fx');
            this.echoGain.gain.setTargetAtTime(active ? 0.6 : 0, this.audioContext.currentTime, 0.1);
        } else if (type === 'filter') {
            const active = btn.classList.contains('active-fx');
            if (!active) {
                btn.classList.add('active-fx');
                this.applyFilter(true);
            } else {
                // Cycle filter types
                const types = ['lowpass', 'highpass', 'bandpass'];
                let idx = (types.indexOf(this.filterType) + 1) % (types.length + 1);

                if (idx === types.length) {
                    btn.classList.remove('active-fx');
                    this.applyFilter(false);
                } else {
                    this.filterType = types[idx];
                    const label = document.getElementById(`filter-type-${this.deckId}`);
                    if (label) label.textContent = this.filterType.substring(0, 3).toUpperCase();
                    this.applyFilter(true);
                }
            }
        }
    }

    applyFilter(active) {
        const now = this.audioContext.currentTime;
        if (!active) {
            // Bypass mode - open up the filter
            this.lowFilter.type = 'lowpass';
            this.lowFilter.frequency.setTargetAtTime(22000, now, 0.2);
            return;
        }

        this.lowFilter.type = this.filterType;
        if (this.filterType === 'lowpass') {
            this.lowFilter.frequency.setTargetAtTime(800, now, 0.2);
            this.lowFilter.Q.setTargetAtTime(2, now, 0.2);
        } else if (this.filterType === 'highpass') {
            this.lowFilter.frequency.setTargetAtTime(2000, now, 0.2);
            this.lowFilter.Q.setTargetAtTime(2, now, 0.2);
        } else if (this.filterType === 'bandpass') {
            this.lowFilter.frequency.setTargetAtTime(1000, now, 0.2);
            this.lowFilter.Q.setTargetAtTime(5, now, 0.2);
        }
    }

    updateUI() {
        const cur = this.audioElement.currentTime;
        const dur = this.audioElement.duration || 0;
        const fmt = (s) => {
            if (isNaN(s) || s < 0) return "00:00";
            return `${Math.floor(s / 60).toString().padStart(2, '0')}:${Math.floor(s % 60).toString().padStart(2, '0')}`;
        };
        if (this.elements.time) this.elements.time.textContent = fmt(cur);
        if (this.elements.remain) this.elements.remain.textContent = `-${fmt(dur - cur)}`;

        if (dur > 0) {
            const pct = (cur / dur) * 100;
            // Ensure no transition for real-time snap
            this.elements.waveform.style.transition = 'none';
            // With 300% width, the container is 1/3 of the total width.
            // Center is at 50% of container, which is 16.66% (1/6) of total width.
            // When pct=0, we want translateX(16.66%). 
            // When pct=100, we want translateX(calc(16.66% - 100%)).
            const shift = 16.66;
            this.elements.waveform.style.transform = `translateX(calc(${shift}% - ${pct}%))`;

            // Dynamic Tonearm Movement (move from outer to inner)
            if (this.elements.toneArm) {
                const angle = this.deckId === 'a' ? (15 + pct * 0.25) : (-15 - pct * 0.25);
                this.elements.toneArm.style.transform = `rotate(${angle}deg)`;
            }
        }

        // Sync Lyrics if this is the active deck (even if paused for seeking)
        if (this.subtitles) {
            this.syncLyrics(cur);
        }
    }

    updateVisualizer() {
        if (!this.isPlaying) return;
        this.analyser.getByteFrequencyData(this.dataArray);

        const bars = this.elements.waveform.children;
        const step = Math.floor(this.dataArray.length / bars.length) || 1;

        for (let i = 0; i < bars.length; i++) {
            const val = this.dataArray[i * step];
            const h = 20 + (val / 255) * 80;
            bars[i].style.height = `${h}%`;
            bars[i].style.opacity = 0.2 + (val / 255) * 0.4; // Subtle deck waveforms
        }
    }
}

class Mixer {
    constructor() {
        this.audioContext = new (window.AudioContext || window.webkitAudioContext)();

        this.deckA = new Deck('a', 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-1.mp3', '#00f3ff', this.audioContext);
        this.deckB = new Deck('b', 'https://www.soundhelix.com/examples/mp3/SoundHelix-Song-8.mp3', '#ff00ff', this.audioContext);

        this.deckA.mixer = this;
        this.deckB.mixer = this;
        this.activeLyricsDeck = this.deckA; // Default to Deck A

        // Connect both to master destination
        this.deckA.gainNode.connect(this.audioContext.destination);
        this.deckB.gainNode.connect(this.audioContext.destination);

        this.setupMixer();
        this.setupSearch();
        this.setupLyricsFocus();
        this.initCentralVisualizer();

        // Initial focus feedback for Deck A
        document.getElementById('disc-a').classList.add('ring-4', 'ring-primary/50');

        // Initial volume sync
        this.updateMasterGains();

        // Global Animation Loop
        this.loop();
    }

    setupLyricsFocus() {
        // Clicking on a deck's header or disc area switches focus
        ['a', 'b'].forEach(id => {
            const disc = document.getElementById(`disc-${id}`);
            const deck = id === 'a' ? this.deckA : this.deckB;

            disc.addEventListener('click', (e) => {
                e.stopPropagation();
                this.activeLyricsDeck = deck;
                deck.renderLyrics();

                // Visual feedback on focus
                ['a', 'b'].forEach(did => {
                    const el = document.getElementById(`disc-${did}`);
                    el.classList.toggle('ring-4', did === id);
                    el.classList.toggle('ring-primary/50', did === id);
                });
            });
        });
    }

    loop() {
        this.deckA.updateVisualizer();
        this.deckB.updateVisualizer();
        requestAnimationFrame(() => this.loop());
    }



    setupMixer() {
        const crossfader = document.getElementById('crossfader');
        const container = crossfader.parentElement;
        let isDragging = false;

        const updateFade = (x) => {
            const rect = container.getBoundingClientRect();
            let pos = Math.max(0, Math.min(rect.width, x - rect.left));
            let val = pos / rect.width;
            crossfader.style.left = `${val * 100}%`;

            // Gain Curves (Equal Power)
            this.deckA.crossGain = Math.cos(val * 0.5 * Math.PI);
            this.deckB.crossGain = Math.sin(val * 0.5 * Math.PI);
            this.updateMasterGains();
        };

        crossfader.addEventListener('mousedown', () => {
            if (this.audioContext.state === 'suspended') this.audioContext.resume();
            isDragging = true;
        });
        window.addEventListener('mousemove', (e) => isDragging && updateFade(e.clientX));
        window.addEventListener('mouseup', () => isDragging = false);

        // Vertical Faders and EQs
        ['a', 'b'].forEach(id => {
            const deck = id === 'a' ? this.deckA : this.deckB;

            // Main Gain
            this.setupSlider(`fader-${id}`, (v) => {
                deck.verticalGain = v;
                this.updateMasterGains();
            }, 'v');

            // EQ High
            this.setupSlider(`eq-high-${id}`, (v) => deck.setEQ('high', v), 'v');
            // EQ Mid
            this.setupSlider(`eq-mid-${id}`, (v) => deck.setEQ('mid', v), 'v');
            // EQ Low
            this.setupSlider(`eq-low-${id}`, (v) => deck.setEQ('low', v), 'v');
        });

        document.getElementById('magic-transition').addEventListener('click', () => this.magicTransition());
    }

    setupSlider(id, cb, type = 'v') {
        const handle = document.getElementById(id);
        const cont = handle.parentElement;
        let drag = false;

        const update = (coord) => {
            const rect = cont.getBoundingClientRect();
            let val;
            if (type === 'v') {
                val = 1 - Math.max(0, Math.min(rect.height, coord - rect.top)) / rect.height;
                handle.style.bottom = `${val * 85}%`;
            } else {
                val = Math.max(0, Math.min(rect.width, coord - rect.left)) / rect.width;
                handle.style.left = `${val * 100}%`;
            }
            cb(val);

            // Update Value Labels if they exist
            const valLabel = document.getElementById(`val-${id}`);
            if (valLabel) {
                if (id.includes('eq')) {
                    valLabel.textContent = ((val - 0.5) * 40).toFixed(1); // dB
                } else if (id.includes('fader')) {
                    valLabel.textContent = `${Math.round(val * 100)}%`;
                }
            }
        };

        handle.addEventListener('mousedown', () => {
            if (this.audioContext.state === 'suspended') this.audioContext.resume();
            drag = true;
        });
        window.addEventListener('mousemove', (e) => drag && update(type === 'v' ? e.clientY : e.clientX));
        window.addEventListener('mouseup', () => drag = false);
    }

    updateMasterGains() {
        if (!this.audioContext) return;
        const now = this.audioContext.currentTime;
        this.deckA.gainNode.gain.setTargetAtTime(this.deckA.verticalGain * this.deckA.crossGain, now, 0.05);
        this.deckB.gainNode.gain.setTargetAtTime(this.deckB.verticalGain * this.deckB.crossGain, now, 0.05);
    }

    setupSearch() {
        const input = document.getElementById('yt-search');
        const results = document.getElementById('search-results');
        const list = document.getElementById('results-list');

        // YouTube Search logic
        let searchTimeout;
        input.addEventListener('input', (e) => {
            const query = e.target.value;
            clearTimeout(searchTimeout);

            if (query.length < 2) {
                results.classList.add('hidden');
                return;
            }

            results.classList.remove('hidden');
            list.innerHTML = '<div class="p-4 text-center text-xs text-gray-400 animate-pulse">Searching YouTube...</div>';

            searchTimeout = setTimeout(async () => {
                try {
                    const proxyHost = window.location.hostname || 'localhost';
                    const response = await fetch(`http://${proxyHost}:3001/search?q=${encodeURIComponent(query)}`);
                    const data = await response.json();

                    if (data.items && data.items.length > 0) {
                        list.innerHTML = data.items.map(item => {
                            const videoId = item.id || (item.url ? item.url.split('=')[1] : null);
                            if (!videoId) return '';
                            return `
                                <div class="p-3 hover:bg-white/5 border-b border-white/5 flex items-center gap-3 result-item" 
                                     data-title="${item.title}" 
                                     data-id="${videoId}">
                                    <div class="relative group shrink-0">
                                        <img src="${item.thumbnail}" class="w-12 h-12 object-cover rounded-lg shadow-lg" />
                                        <div class="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity rounded-lg">
                                            <span class="material-symbols-outlined text-white text-sm">play_circle</span>
                                        </div>
                                    </div>
                                    <div class="min-w-0 flex-1">
                                        <p class="text-xs font-bold text-white truncate mb-1">${item.title}</p>
                                        <p class="text-[10px] text-gray-400 truncate">${item.uploaderName || 'Unknown'}</p>
                                        <div class="flex gap-2 mt-2">
                                            <button class="load-deck-btn px-2 py-1 bg-deck-a/20 text-deck-a border border-deck-a/30 rounded text-[9px] font-bold hover:bg-deck-a hover:text-black transition-all" data-deck="a">LOAD A</button>
                                            <button class="load-deck-btn px-2 py-1 bg-deck-b/20 text-deck-b border border-deck-b/30 rounded text-[9px] font-bold hover:bg-deck-b hover:text-black transition-all" data-deck="b">LOAD B</button>
                                        </div>
                                    </div>
                                    <div class="text-[10px] text-gray-500 font-mono">${item.durationString || '--:--'}</div>
                                </div>
                            `;
                        }).join('');

                        list.querySelectorAll('.load-deck-btn').forEach(btn => {
                            btn.addEventListener('click', (e) => {
                                e.stopPropagation();
                                const item = btn.closest('.result-item');
                                const deckId = btn.dataset.deck;
                                const deck = deckId === 'a' ? this.deckA : this.deckB;

                                deck.loadTrack(null, item.dataset.title, true, item.dataset.id);
                                results.classList.add('hidden');
                                input.value = '';
                            });
                        });
                    } else {
                        list.innerHTML = '<div class="p-4 text-center text-xs text-gray-500">No results found</div>';
                    }
                } catch (err) {
                    console.error("Search error:", err);
                    list.innerHTML = '<div class="p-4 text-center text-xs text-red-400">Search Error: Proxy not connected</div>';
                }
            }, 300);
        });

        // Close search on click outside
        window.addEventListener('click', (e) => {
            if (!results.contains(e.target) && e.target !== input) {
                results.classList.add('hidden');
            }
        });

        // YT Connect / Sync Button
        const syncBtn = document.getElementById('yt-connect');
        syncBtn?.addEventListener('click', () => this.checkYouTubeHealth(true));

        // Initial Health Check
        setTimeout(() => this.checkYouTubeHealth(), 1000);
        setInterval(() => this.checkYouTubeHealth(), 60000); // Check every minute
    }

    async checkYouTubeHealth(isManual = false) {
        const syncBtn = document.getElementById('yt-connect');
        if (!syncBtn) return;

        if (isManual) {
            syncBtn.textContent = "SYNCING...";
            syncBtn.classList.add('animate-pulse');
        }

        try {
            const proxyHost = window.location.hostname || 'localhost';
            const res = await fetch(`http://${proxyHost}:3001/health`);
            const data = await res.json();

            if (res.ok && data.status === 'healthy') {
                syncBtn.textContent = "✓ YT SYNC";
                syncBtn.classList.remove('animate-pulse', 'text-red-500', 'bg-red-600/10', 'border-red-500/20');
                syncBtn.classList.add('text-green-400', 'bg-green-600/10', 'border-green-500/20');
                if (isManual) console.log("YouTube API Connection Verified");
            } else {
                throw new Error();
            }
        } catch (err) {
            syncBtn.textContent = "⚠ YT OFFLINE";
            syncBtn.classList.remove('animate-pulse', 'text-green-400', 'bg-green-600/10', 'border-green-500/20');
            syncBtn.classList.add('text-red-500', 'bg-red-600/10', 'border-red-500/20');
            if (isManual) alert("YouTube Proxy not responding. Please ensure 'npm run proxy' is running.");
        }
    }

    magicTransition() {
        if (this._isTransitioning) return;
        this._isTransitioning = true;

        const cf = document.getElementById('crossfader');
        const currentLeft = parseFloat(cf.style.left) || 50;
        const target = currentLeft < 50 ? 100 : 0;
        const diff = target - currentLeft;
        let progress = 0;

        const interval = setInterval(() => {
            progress += 0.02;
            const pos = currentLeft + (diff * progress);
            cf.style.left = `${pos}%`;

            const val = pos / 100;
            this.deckA.crossGain = Math.cos(val * 0.5 * Math.PI);
            this.deckB.crossGain = Math.sin(val * 0.5 * Math.PI);
            this.updateMasterGains();

            if (progress >= 1) {
                clearInterval(interval);
                this._isTransitioning = false;
                if (target === 100) {
                    this.deckA.pause();
                    this.deckB.play();
                } else {
                    this.deckB.pause();
                    this.deckA.play();
                }
            }
        }, 20);
    }

    initCentralVisualizer() {
        // Central visualizer removed for interactive lyrics
    }
}

window.addEventListener('DOMContentLoaded', () => new Mixer());
