document.addEventListener('DOMContentLoaded', () => {

    function parsePuzzleJson(text) {
        return JSON.parse(text.replace(/^\uFEFF/, '').trim());
    }
    async function loadPuzzleData(candidates) {
        const cacheBust = 'ts=' + Date.now();
        const loadErrors = [];

        for (const file of candidates) {
            try {
                const response = await fetch(file + '?' + cacheBust, { cache: 'no-store' });
                if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

                const parsed = parsePuzzleJson(await response.text());
                if (!parsed || !parsed.metadata || !parsed.clues) {
                    throw new Error('Invalid puzzle format (missing metadata or clues).');
                }

                return parsed;
            } catch (error) {
                loadErrors.push(`${file}: ${error.message}`);
            }
        }

        throw new Error('Could not load puzzle data. Tried: ' + loadErrors.join(' | '));
    }

    function getLevelPuzzleCandidates(levelNum) {
        if (levelNum === 2) return ['puzzle-level2.json', 'level2.json'];
        if (levelNum === 1) return ['puzzle.json', 'level1.json'];

        return [
            `puzzle-level${levelNum}.json`,
            `level${levelNum}.json`,
            'puzzle.json'
        ];
    }
    function normalizeClues(rawClues) {
        const across = [];
        const down = [];
        const seen = new Set();

        const addClue = (clue, fallbackDirection) => {
            if (!clue || clue.number == null) return;
            const direction = String(clue.direction || fallbackDirection || 'across').toLowerCase();
            const key = direction + '-' + clue.number;
            if (seen.has(key)) return;
            seen.add(key);
            const normalized = {
                ...clue,
                direction,
                answer: String(clue.answer || '').toUpperCase(),
                clue: String(clue.clue || clue.question || clue.text || '').trim()
            };
            if (!normalized.clue || !normalized.answer) return;
            if (direction === 'down') down.push(normalized);
            else across.push(normalized);
        };

        (rawClues.across || []).forEach((clue) => addClue(clue, 'across'));
        (rawClues.down || []).forEach((clue) => addClue(clue, 'down'));

        across.sort((a, b) => a.number - b.number);
        down.sort((a, b) => a.number - b.number);
        return { across, down };
    }

    // === Analytics Integration ===
    const analytics = new AnalyticsManager();
    const GAME_ID = 'crossword_puzzle';
    const SESSION_ID = 'session_' + Date.now();
    analytics.initialize(GAME_ID, SESSION_ID);
    let levelStartTime = 0;
    let checkAttempts = 0;
    let currentLevelId = 'level_1';

    // DOM Elements
    const gridElement = document.getElementById('crossword-grid');
    const acrossCluesElement = document.getElementById('across-clues');
    const downCluesElement = document.getElementById('down-clues');
    const titleElement = document.getElementById('puzzle-title');
    const levelElement = document.getElementById('puzzle-level');
    const progressText = document.getElementById('progress-text');
    const backBtn = document.getElementById('back-btn');
    const hintBtn = document.getElementById('hint-btn');
    const checkButton = document.getElementById('check-btn');
    const submitButton = document.getElementById('submit-btn');
    const successOverlay = document.getElementById('success-overlay');
    const timesUpOverlay = document.getElementById('times-up-overlay');
    const incompleteOverlay = document.getElementById('incomplete-overlay');
    const restartButton = document.getElementById('restart-btn');
    const homeButton = document.getElementById('home-btn');
    const incompleteOkButton = document.getElementById('incomplete-ok-btn');
    const timerElement = document.getElementById('timer');
    const scoreDisplayElement = document.getElementById('score-display');
    const adminPanel = document.getElementById('admin-panel');
    const gameContainer = document.querySelector('.game-container');

    // State Management
    let currentPuzzleData = null;
    let gridState;
    let currentDirection = 'across';
    let activeClueInfo = null;
    let lastFocusedCell = { row: -1, col: -1 };
    let timerInterval = null;
    let timeRemaining = 0;
    const GAME_DURATION = 600; // 10 minutes in seconds

    // --- GAME FLOW & INITIALIZATION ---

    async function startGame() {
        try {
            currentPuzzleData = await loadPuzzleData(getLevelPuzzleCandidates(1));
            initializeGame();
            // --- Analytics: Start Level ---
            levelStartTime = Date.now();
            checkAttempts = 0;
            currentLevelId = 'level_1';
            analytics.startLevel(currentLevelId);
            
            // Debug: Make analytics accessible in console for testing
            window.debugAnalytics = analytics;
            console.log('[Game] Analytics is accessible via window.debugAnalytics');
        } catch(error) {
            console.error("Failed to start game:", error);
            gridElement.innerHTML = `<p style="color: var(--error-color);">Could not load puzzle. Please check puzzle.json and refresh.</p>`;
        }
    }

    function initializeGame() {
        lastFocusedCell = { row: -1, col: -1 };
        currentDirection = 'across';
        timeRemaining = GAME_DURATION;
        
        try {
            const { metadata, clues: rawClues } = currentPuzzleData;
            const clues = normalizeClues(rawClues);
            currentPuzzleData.clues = clues;
            const { rows, cols } = metadata.size;
            if(titleElement) titleElement.textContent = metadata.title;
            if(levelElement) levelElement.textContent = 'Level 1';
            gridState = Array(rows).fill(null).map(() => Array(cols).fill(null));
            gridElement.style.setProperty('--grid-rows', rows);
            gridElement.style.setProperty('--grid-cols', cols);
            populateGridState(clues.across);
            populateGridState(clues.down);
            renderGrid(rows, cols);
            acrossCluesElement.innerHTML = '';
            downCluesElement.innerHTML = '';
            renderClues(clues.across, acrossCluesElement, 'across');
            renderClues(clues.down, downCluesElement, 'down');
            startTimer();
        } catch (error) {
            console.error("CRITICAL ERROR building puzzle:", error);
            gridElement.innerHTML = `<p style="color: var(--error-color);">A critical error occurred while building the puzzle.</p>`;
        }
    }
    
    // --- TIMER LOGIC ---

    function startTimer() {
        if (timerInterval) clearInterval(timerInterval);

        const updateDisplay = () => {
            const minutes = Math.floor(timeRemaining / 60);
            const seconds = timeRemaining % 60;
            timerElement.textContent = `${minutes}:${seconds.toString().padStart(2, '0')}`;
        };

        updateDisplay();
        timerInterval = setInterval(() => {
            if (timeRemaining > 0) {
                timeRemaining--;
                updateDisplay();
            } else {
                endGameByTimeUp();
            }
        }, 1000);
    }

    function endGameByTimeUp() {
        clearInterval(timerInterval);
        timerElement.textContent = "0:00";
        timesUpOverlay.classList.remove('hidden');
        document.querySelectorAll('.cell-input').forEach(input => { input.readOnly = true; });
        checkButton.disabled = true;
        submitButton.disabled = true;
    }

    // --- GRID & CLUE RENDERING ---

    function populateGridState(clueList) {
        [...clueList].sort((a, b) => a.number - b.number).forEach(clue => {
            const answer = clue.answer.toUpperCase();
            for (let i = 0; i < answer.length; i++) {
                const r = clue.direction === 'across' ? clue.row : clue.row + i;
                const c = clue.direction === 'across' ? clue.col + i : clue.col;
                if (!gridState[r][c]) gridState[r][c] = { answer: '', words: [] };
                gridState[r][c].answer = answer[i];
                if (!gridState[r][c].words.some(w => w.number === clue.number && w.direction === clue.direction)) {
                    gridState[r][c].words.push({ number: clue.number, direction: clue.direction });
                }
                if (i === 0) gridState[r][c].clueNumber = clue.number;
            }
        });
    }

    function renderGrid(rows, cols) {
        gridElement.innerHTML = '';
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const cellData = gridState[r][c];
                const cell = document.createElement('div');
                cell.className = 'grid-cell';
                cell.dataset.row = r;
                cell.dataset.col = c;
                
                const devCoords = document.createElement('div');
                devCoords.className = 'dev-coords';
                devCoords.textContent = `${r},${c}`;
                cell.appendChild(devCoords);

                if (!cellData) {
                    cell.classList.add('empty');
                } else {
                    const devAnswer = document.createElement('div');
                    devAnswer.className = 'dev-answer';
                    devAnswer.textContent = cellData.answer;
                    cell.appendChild(devAnswer);

                    if (cellData.clueNumber) {
                        const numDiv = document.createElement('div');
                        numDiv.className = 'clue-number';
                        numDiv.textContent = cellData.clueNumber;
                        cell.appendChild(numDiv);
                    }
                    const input = document.createElement('input');
                    input.type = 'text';
                    input.maxLength = 1;
                    input.className = 'cell-input';
                    input.dataset.answer = cellData.answer.toUpperCase();
                    input.addEventListener('input', handleCellInput);
                    input.addEventListener('focus', () => handleFocus(r, c));
                    input.addEventListener('keydown', handleKeyDown);
                    cell.appendChild(input);
                }
                gridElement.appendChild(cell);
            }
        }
        updateProgress();
    }

    function updateProgress() {
        const inputs = [...document.querySelectorAll('.cell-input')];
        const filledCount = inputs.filter(input => input.value.trim() !== '').length;
        const totalCells = inputs.length;
        if (progressText) {
            progressText.textContent = `${filledCount}/${totalCells}`;
        }
    }

    function renderClues(clueList, listElement, direction) {
        listElement.innerHTML = '';
        [...clueList].sort((a, b) => a.number - b.number).forEach(clue => {
            const li = document.createElement('li');
            li.textContent = `${clue.number}. ${clue.clue}`;
            li.dataset.number = clue.number;
            li.dataset.direction = direction;
            li.addEventListener('click', handleClueClick);
            listElement.appendChild(li);
        });
        listElement.dataset.count = String(clueList.length);
    }

    // --- USER INPUT & INTERACTION ---

    function handleCellInput(e) {
        e.target.value = e.target.value.toUpperCase();
        if (e.target.value.length === 0 || !activeClueInfo) return;

        const { row: startRow, col: startCol, answer } = activeClueInfo;
        const currentCellPos = e.target.parentElement.dataset;
        let currentWordIndex = (currentDirection === 'across')
            ? parseInt(currentCellPos.col) - startCol
            : parseInt(currentCellPos.row) - startRow;
        
        if (currentWordIndex < answer.length - 1) {
            const nextIndex = currentWordIndex + 1;
            const r = (currentDirection === 'across') ? startRow : startRow + nextIndex;
            const c = (currentDirection === 'across') ? startCol + nextIndex : startCol;
            const nextCell = document.querySelector(`.grid-cell[data-row="${r}"][data-col="${c}"] input`);
            if (nextCell && !nextCell.readOnly) nextCell.focus();
        }
        updateProgress();
    }

    function handleKeyDown(e) {
        const cell = e.target.parentElement;
        let { row, col } = cell.dataset;
        row = parseInt(row); col = parseInt(col);

        if (e.key === 'Backspace') {
            if (e.target.value !== '') {
                e.target.value = '';
                updateProgress();
                return;
            }
            e.preventDefault();
            const prevR = (currentDirection === 'down') ? row - 1 : row;
            const prevC = (currentDirection === 'across') ? col - 1 : col;
            const prevCell = document.querySelector(`.grid-cell[data-row="${prevR}"][data-col="${prevC}"] input`);
            if (prevCell) prevCell.focus();
            updateProgress();
            return;
        }

        let nextR = row, nextC = col;
        switch (e.key) {
            case 'ArrowUp': nextR--; break;
            case 'ArrowDown': nextR++; break;
            case 'ArrowLeft': nextC--; break;
            case 'ArrowRight': nextC++; break;
            default: return;
        }
        const nextCell = document.querySelector(`.grid-cell[data-row="${nextR}"][data-col="${nextC}"] input`);
        if (nextCell) {
            e.preventDefault();
            nextCell.focus();
        }
    }
    
    function handleFocus(row, col) {
        const cellData = gridState[row][col];
        if (!cellData) return;
        const hasAcross = cellData.words.some(w => w.direction === 'across');
        const hasDown = cellData.words.some(w => w.direction === 'down');
        
        if (lastFocusedCell.row === row && lastFocusedCell.col === col) {
            if (hasAcross && hasDown) currentDirection = currentDirection === 'across' ? 'down' : 'across';
        } else {
            const isCurrentDirectionValid = (currentDirection === 'across' && hasAcross) || (currentDirection === 'down' && hasDown);
            if (!isCurrentDirectionValid) currentDirection = hasAcross ? 'across' : 'down';
        }
        lastFocusedCell = { row, col };
        highlightWord(row, col, currentDirection);
    }

    function handleClueClick(e) {
        const { number, direction } = e.target.dataset;
        const clue = currentPuzzleData.clues[direction].find(c => c.number == number);
        if (clue) {
            currentDirection = direction;
            const firstCellInput = document.querySelector(`.grid-cell[data-row="${clue.row}"][data-col="${clue.col}"] input`);
            if (firstCellInput) firstCellInput.focus();
        }
    }

    function highlightWord(row, col, direction) {
        document.querySelectorAll('.focused-word, li.highlighted').forEach(el => el.classList.remove('highlighted', 'focused-word'));
        const cellData = gridState[row][col];
        if (!cellData) return;
        const wordInfo = cellData.words.find(w => w.direction === direction);
        if (!wordInfo) return;
        activeClueInfo = currentPuzzleData.clues[direction].find(c => c.number === wordInfo.number);
        if (!activeClueInfo) return;
        document.querySelector(`li[data-number="${activeClueInfo.number}"][data-direction="${direction}"]`)?.classList.add('highlighted');
        for (let i = 0; i < activeClueInfo.answer.length; i++) {
            const r = direction === 'across' ? activeClueInfo.row : activeClueInfo.row + i;
            const c = direction === 'across' ? activeClueInfo.col + i : activeClueInfo.col;
            document.querySelector(`.grid-cell[data-row="${r}"][data-col="${c}"]`)?.classList.add('focused-word');
        }
    }

    // --- PUZZLE CHECKING & SUBMISSION ---

    function checkCompletion() {
        if ([...document.querySelectorAll('.cell-input')].every(input => input.value.trim() !== '')) {
            checkButton.classList.add('hidden');
            submitButton.classList.remove('hidden');
        } else {
            incompleteOverlay.classList.remove('hidden');
        }
    }

    function submitPuzzle() {
        console.log('[Game] Submit Puzzle button clicked');
        const inputs = document.querySelectorAll('.cell-input');
        let allCorrect = true;
        // --- Analytics: Track Check Attempt as Task ---
        checkAttempts++;
        let correctCount = 0;
        let incorrectCount = 0;
        let emptyCount = 0;
        inputs.forEach(input => {
            const enteredValue = input.value.toUpperCase();
            const correctValue = input.dataset.answer;
            if (enteredValue === '') {
                emptyCount++;
            } else if (enteredValue === correctValue) {
                correctCount++;
                input.classList.add('correct');
            } else {
                incorrectCount++;
                allCorrect = false;
                input.classList.add('incorrect-flash');
            }
        });

        const timeSinceStart = Date.now() - levelStartTime;
        const accuracy = (correctCount + incorrectCount + emptyCount) > 0 ? (correctCount / (correctCount + incorrectCount + emptyCount)) * 100 : 0;
        
        console.log(`[Game] Validation results - Correct: ${correctCount}, Incorrect: ${incorrectCount}, Empty: ${emptyCount}, All Correct: ${allCorrect}`);
        
        analytics.recordTask(
            currentLevelId,
            'check_attempt_' + checkAttempts,
            `Check Puzzle Attempt #${checkAttempts}`,
            'all_correct',
            allCorrect ? 'all_correct' : 'has_errors',
            timeSinceStart,
            0
        );
        analytics.addRawMetric('check_attempts', checkAttempts);
        analytics.addRawMetric('correct_items', correctCount);
        analytics.addRawMetric('incorrect_items', incorrectCount);
        analytics.addRawMetric('empty_items', emptyCount);
        analytics.addRawMetric('accuracy_percent', accuracy.toFixed(1));
        analytics.addRawMetric('time_elapsed_seconds', Math.floor(timeSinceStart / 1000));

        if (allCorrect) {
            console.log('[Game] All answers correct! Calculating score...');
            clearInterval(timerInterval);
            const timeTaken = Date.now() - levelStartTime;
            const baseXP = 100;
            const timeBonus = Math.max(0, 50 - Math.floor(timeTaken / 10000));
            const attemptBonus = Math.max(0, 50 - (checkAttempts - 1) * 10);
            const finalScore = baseXP + timeBonus + attemptBonus;
            console.log(`[Game] Final score: ${finalScore} (base: ${baseXP}, timeBonus: ${timeBonus}, attemptBonus: ${attemptBonus})`);
            scoreDisplayElement.textContent = finalScore;
            inputs.forEach(input => input.readOnly = true);
            successOverlay.classList.remove('hidden');
            // --- Analytics: End Level and Submit Report ---
            console.log('[Game] Submitting analytics report...');
            analytics.addRawMetric('final_score', finalScore);
            analytics.addRawMetric('base_xp', baseXP);
            analytics.addRawMetric('time_bonus', timeBonus);
            analytics.addRawMetric('attempt_bonus', attemptBonus);
            analytics.endLevel(currentLevelId, true, timeTaken, finalScore);
            analytics.submitReport();
            console.log('[Game] Analytics report submitted');
        } else {
            console.log(`[Game] Incorrect answers found. Correct: ${correctCount}, Incorrect: ${incorrectCount}`);
            setTimeout(() => {
                inputs.forEach(input => {
                    input.classList.remove('incorrect-flash');
                    if (input.classList.contains('correct')) {
                        input.readOnly = true;
                    }
                });
            }, 2000); // Remove flash after 2 seconds
        }
    }

    // --- SECRET CODES & EVENT LISTENERS ---

    let keySequence = "";
    document.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.key.length > 1) return;
        keySequence += (e.key === '`' || e.key === '~') ? '~' : e.key.toLowerCase();
        
        const codes = {
            "~asd": () => adminPanel.classList.toggle('hidden'),
            "~adev": () => gameContainer.classList.add('dev-mode', 'dev-answers-mode'),
            "~dev": () => {
                gameContainer.classList.toggle('dev-mode');
                gameContainer.classList.remove('dev-answers-mode');
            },
            "~sdev": () => gameContainer.classList.remove('dev-mode', 'dev-answers-mode')
        };

        for (const code in codes) {
            if (keySequence.endsWith(code)) {
                codes[code]();
                keySequence = "";
                return;
            }
        }
        if (keySequence.length > 5) keySequence = keySequence.slice(-5);
    });

    if (checkButton) checkButton.addEventListener('click', checkCompletion);
    if (submitButton) submitButton.addEventListener('click', submitPuzzle);
    if (restartButton) restartButton.addEventListener('click', () => location.reload());
    if (homeButton) homeButton.addEventListener('click', () => { window.location.href = 'index.html'; });
    if (incompleteOkButton) incompleteOkButton.addEventListener('click', () => incompleteOverlay.classList.add('hidden'));
    if (backBtn) backBtn.addEventListener('click', () => { window.location.href = 'index.html'; });
    if (hintBtn) hintBtn.addEventListener('click', () => { alert('Hint feature coming soon!'); });
    
    // --- Track Incomplete Sessions on Unload ---
    window.addEventListener('beforeunload', () => {
        if (currentLevelId && levelStartTime > 0) {
            const timeTaken = Date.now() - levelStartTime;
            analytics.endLevel(currentLevelId, false, timeTaken, 0);
            analytics.submitReport();
        }
    });

    // Start Game
    startGame();
});

