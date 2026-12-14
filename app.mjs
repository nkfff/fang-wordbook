import {
  DEFAULT_WORDS,
  estimateCompletion,
  matchesSpelling,
  parseWordImport,
  pickRandomWord,
  wrongWordKey
} from "./logic.mjs";

const STORAGE_KEY = "vocabulary-light-study-v1";
const HUMAN_AUDIO_API = "https://api.dictionaryapi.dev/api/v2/entries/en/";
const $ = (id) => document.getElementById(id);
const localDate = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

function createBook(id, name, words, progress = {}) {
  return {
    id,
    name,
    words,
    learnedIds: progress.learnedIds ?? [],
    learnedDates: progress.learnedDates ?? {},
    skippedIds: progress.skippedIds ?? [],
    currentId: progress.currentId ?? ""
  };
}

function freshState() {
  return {
    books: [createBook("starter", "基础词库", DEFAULT_WORDS)],
    activeBookId: "starter",
    wrongBook: [],
    dailyGoal: 20
  };
}

function cleanBook(book) {
  if (!book || typeof book.id !== "string" || !Array.isArray(book.words)) return null;
  const words = book.words.filter((word) =>
    word && typeof word.id === "string" && typeof word.word === "string"
  );
  const wordIds = new Set(words.map((word) => word.id));
  return createBook(book.id, String(book.name || "未命名词书"), words, {
    learnedIds: Array.isArray(book.learnedIds) ? book.learnedIds.filter((id) => wordIds.has(id)) : [],
    learnedDates: book.learnedDates && typeof book.learnedDates === "object" ? book.learnedDates : {},
    skippedIds: Array.isArray(book.skippedIds) ? book.skippedIds.filter((id) => wordIds.has(id)) : [],
    currentId: typeof book.currentId === "string" && wordIds.has(book.currentId) ? book.currentId : ""
  });
}

function loadState() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!stored || typeof stored !== "object") return freshState();

    if (Array.isArray(stored.books)) {
      const books = stored.books.map(cleanBook).filter(Boolean);
      if (!books.length) return freshState();
      const knownEntries = new Set(books.flatMap((book) =>
        book.words.map((word) => wrongWordKey(book.id, word.id))
      ));
      return {
        books,
        activeBookId: books.some((book) => book.id === stored.activeBookId) ? stored.activeBookId : books[0].id,
        wrongBook: Array.isArray(stored.wrongBook)
          ? [...new Set(stored.wrongBook.filter((key) => knownEntries.has(key)))]
          : [],
        dailyGoal: Number.isInteger(stored.dailyGoal) && stored.dailyGoal > 0 && stored.dailyGoal <= 500
          ? stored.dailyGoal
          : 20
      };
    }

    if (Array.isArray(stored.words)) {
      const legacyBook = cleanBook({
        id: "legacy-default",
        name: stored.bookName || "默认词书",
        words: stored.words,
        learnedIds: stored.learnedIds,
        learnedDates: stored.learnedDates,
        skippedIds: stored.skippedIds,
        currentId: stored.currentId
      });
      if (legacyBook) {
        return {
          books: [legacyBook],
          activeBookId: legacyBook.id,
          wrongBook: [],
          dailyGoal: Number.isInteger(stored.dailyGoal) && stored.dailyGoal > 0 && stored.dailyGoal <= 500
            ? stored.dailyGoal
            : 20
        };
      }
    }
  } catch {
    return freshState();
  }
  return freshState();
}

let state = loadState();
let activeWord = null;
let checked = false;
let viewMode = "study";
let toastTimer;
let currentAudio = null;
let audioRequestId = 0;
const humanAudioCache = new Map();

function currentBook() {
  return state.books.find((book) => book.id === state.activeBookId) ?? state.books[0];
}

function getWord(bookId, wordId) {
  return state.books.find((book) => book.id === bookId)?.words.find((word) => word.id === wordId);
}

function isInWrongBook(book, word) {
  return state.wrongBook.includes(wrongWordKey(book.id, word.id));
}

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function chooseNext(excludeCurrent = true) {
  stopPronunciation();
  const book = currentBook();
  if (!book) {
    activeWord = null;
    return;
  }
  activeWord = pickRandomWord(
    book.words,
    book.learnedIds,
    book.skippedIds,
    excludeCurrent ? book.currentId : ""
  );
  book.currentId = activeWord?.id ?? "";
  checked = false;
  save();
}

function setMode(mode) {
  viewMode = mode;
  $("studyMode").classList.toggle("active", mode === "study");
  $("wrongMode").classList.toggle("active", mode === "wrong");
  $("studyCard").hidden = mode !== "study";
  $("wrongPanel").hidden = mode !== "wrong";
  $("goalCard").hidden = mode !== "study";
  render();
}

function renderBooks() {
  const select = $("bookSelect");
  const selectedId = currentBook()?.id;
  select.replaceChildren();
  for (const book of state.books) {
    const option = document.createElement("option");
    option.value = book.id;
    option.textContent = book.name;
    option.selected = book.id === selectedId;
    select.append(option);
  }
  $("bookCount").textContent = `${state.books.length} ${state.books.length === 1 ? "BOOK" : "BOOKS"}`;
  $("activeBookName").textContent = currentBook()?.name ?? "未选择词书";
}

function renderStats() {
  const today = localDate();
  const book = currentBook();
  if (!book) return;
  const learned = new Set(book.learnedIds);
  const remaining = Math.max(0, book.words.length - learned.size);
  const todayCount = state.books.reduce((sum, item) => sum + Number(item.learnedDates[today] || 0), 0);
  const goal = state.dailyGoal;
  const estimate = estimateCompletion(remaining, goal, book.learnedDates, today);
  $("todayLabel").textContent = new Intl.DateTimeFormat("zh-CN", {
    month: "long",
    day: "numeric",
    weekday: "long"
  }).format(new Date());
  $("todayCount").textContent = todayCount;
  $("totalCount").textContent = book.words.length;
  $("learnedCount").textContent = learned.size;
  $("remainingCount").textContent = remaining;
  $("dailyGoal").value = goal;
  $("goalProgressText").textContent = `${todayCount} / ${goal}`;
  $("goalProgressBar").style.width = `${Math.min(100, (todayCount / goal) * 100)}%`;

  if (estimate.source === "complete") {
    $("estimate").textContent = "已完成";
    $("estimateNote").textContent = "这本词书已全部掌握";
  } else {
    $("estimate").textContent = `约 ${estimate.days} 天`;
    $("estimateNote").textContent = estimate.source === "history"
      ? "按本书之前的学习速度估算"
      : `按每天 ${goal} 个的目标估算`;
  }
  $("streakText").textContent = todayCount >= goal
    ? "今日目标已达成，继续保持。"
    : `再掌握 ${Math.max(0, goal - todayCount)} 个，就完成今天的目标。`;
}

function renderCard() {
  const book = currentBook();
  const noWords = !book || book.words.length === 0;
  const empty = !activeWord || noWords;
  $("wordPractice").hidden = empty;
  $("emptyState").hidden = !empty;
  if (empty) {
    const allMastered = book?.words.every((word) => book.learnedIds.includes(word.id));
    $("emptyTitle").textContent = noWords ? "这本词书还是空的" : "本轮练习完成";
    $("emptyMessage").textContent = noWords
      ? "请添加包含单词的词书文件。"
      : allMastered
        ? "你已经掌握了这本词书中的全部单词。"
        : "你已看过本轮所有未掌握的单词，可以重新抽取。";
    $("restartButton").hidden = noWords || allMastered;
    $("wrongToggle").hidden = true;
    return;
  }

  $("wrongToggle").hidden = false;
  const remainingThisRound = book.words.filter((word) =>
    !book.learnedIds.includes(word.id) && !book.skippedIds.includes(word.id)
  ).length;
  $("wordProgress").textContent = `本轮剩余 ${remainingThisRound} 词`;
  $("phonetic").textContent = activeWord.phonetic || "";
  $("meaning").textContent = activeWord.meaning || "请先听发音，再回忆这个单词。";
  $("example").textContent = activeWord.example ? `例句：${activeWord.example}` : "";
  $("spellingInput").value = "";
  $("feedback").textContent = "";
  $("feedback").className = "feedback";
  $("answerActions").hidden = !checked;
  $("spellingInput").disabled = checked;
  $("spellingForm").querySelector("button[type=submit]").disabled = checked;
  $("showAnswerButton").hidden = checked;
  $("soundHint").textContent = checked ? activeWord.word : "查询 Wikimedia 真人录音";
  $("audioCredit").hidden = true;
  if (checked) $("spellingInput").value = activeWord.word;
  const inWrongBook = isInWrongBook(book, activeWord);
  $("wrongToggle").classList.toggle("is-added", inWrongBook);
  $("wrongToggle").innerHTML = inWrongBook
    ? '<span aria-hidden="true">✓</span> 已加入错词本 · 点击移除'
    : '<span aria-hidden="true">＋</span> 加入错词本';
}

function renderWrongBook() {
  const list = $("wrongList");
  list.replaceChildren();
  const entries = state.wrongBook.map((key) => {
    const [bookId, wordId] = JSON.parse(key);
    const book = state.books.find((item) => item.id === bookId);
    const word = getWord(bookId, wordId);
    return book && word ? { book, word } : null;
  }).filter(Boolean);

  $("wrongCount").textContent = entries.length;
  $("wrongQueueCount").textContent = entries.length;
  $("wrongEmpty").hidden = entries.length > 0;
  for (const { book, word } of entries) {
    const item = document.createElement("article");
    item.className = "wrong-item";
    const wordInfo = document.createElement("div");
    wordInfo.className = "wrong-word-info";
    const heading = document.createElement("div");
    heading.className = "wrong-word-heading";
    const title = document.createElement("strong");
    title.textContent = word.word;
    const phonetic = document.createElement("span");
    phonetic.textContent = word.phonetic || "";
    heading.append(title, phonetic);
    const meaning = document.createElement("p");
    meaning.textContent = word.meaning || "（未提供释义）";
    const source = document.createElement("small");
    source.textContent = book.name;
    wordInfo.append(heading, meaning, source);

    const actions = document.createElement("div");
    actions.className = "wrong-item-actions";
    const practice = document.createElement("button");
    practice.type = "button";
    practice.className = "button button-secondary";
    practice.textContent = "去练习";
    practice.addEventListener("click", () => {
      state.activeBookId = book.id;
      book.skippedIds = book.skippedIds.filter((id) => id !== word.id);
      book.currentId = word.id;
      activeWord = word;
      save();
      setMode("study");
      renderBooks();
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "button button-danger";
    remove.textContent = "移除";
    remove.setAttribute("aria-label", `从错词本移除 ${word.word}`);
    remove.addEventListener("click", () => {
      state.wrongBook = state.wrongBook.filter((key) => key !== wrongWordKey(book.id, word.id));
      save();
      render();
    });
    actions.append(practice, remove);
    item.append(wordInfo, actions);
    list.append(item);
  }
}

function render() {
  renderBooks();
  renderStats();
  renderCard();
  renderWrongBook();
}

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 3000);
}

function stopPronunciation() {
  audioRequestId += 1;
  if (!currentAudio) return;
  currentAudio.pause();
  currentAudio.currentTime = 0;
  currentAudio = null;
}

async function findHumanRecording(word) {
  const cacheKey = word.trim().toLocaleLowerCase();
  if (humanAudioCache.has(cacheKey)) return humanAudioCache.get(cacheKey);
  const response = await fetch(`${HUMAN_AUDIO_API}${encodeURIComponent(word)}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(10000)
  });
  if (response.status === 404) {
    humanAudioCache.set(cacheKey, null);
    return null;
  }
  if (!response.ok) throw new Error(`词典服务返回 ${response.status}`);
  const entries = await response.json();
  const recordings = entries.flatMap((entry) => entry.phonetics ?? [])
    .filter((phonetic) =>
      typeof phonetic.audio === "string" &&
      phonetic.audio.startsWith("https://") &&
      typeof phonetic.sourceUrl === "string" &&
      phonetic.sourceUrl.includes("commons.wikimedia.org")
    );
  recordings.sort((left, right) => Number(/-us\.mp3(?:$|\?)/i.test(right.audio)) -
    Number(/-us\.mp3(?:$|\?)/i.test(left.audio)));
  const recording = recordings[0] ?? null;
  humanAudioCache.set(cacheKey, recording);
  return recording;
}

async function speakWord() {
  if (!activeWord) return;
  stopPronunciation();
  const requestId = audioRequestId;
  const word = activeWord.word;
  $("audioCredit").hidden = true;
  $("soundHint").textContent = "正在查找真人录音…";
  try {
    const recording = await findHumanRecording(word);
    if (requestId !== audioRequestId || activeWord?.word !== word) return;
    if (!recording) {
      $("soundHint").textContent = "没有找到可验证的真人录音";
      showToast("这个词暂未收录可验证来源的真人录音，没有使用机器合成语音。");
      return;
    }

    const audio = new Audio(recording.audio);
    currentAudio = audio;
    const accent = /-us\.mp3(?:$|\?)/i.test(recording.audio) ? "美音" : /-uk\.mp3(?:$|\?)/i.test(recording.audio) ? "英音" : "原录音";
    $("soundHint").textContent = `Wikimedia 真人录音 · ${accent}`;
    const credit = $("audioCredit");
    credit.href = recording.sourceUrl;
    credit.textContent = `查看录音来源${recording.license?.name ? ` · ${recording.license.name}` : ""}`;
    credit.title = recording.license?.name ? `音频许可：${recording.license.name}` : "Wikimedia Commons 音频来源";
    credit.hidden = false;
    audio.onended = () => {
      if (currentAudio !== audio) return;
      currentAudio = null;
      if (activeWord?.word === word) $("soundHint").textContent = `真人录音已播放 · ${accent}`;
    };
    audio.onerror = () => {
      if (currentAudio !== audio) return;
      currentAudio = null;
      $("soundHint").textContent = "真人录音暂不可用";
      showToast("录音文件暂不可用，请检查网络或稍后重试。");
    };
    await audio.play();
  } catch {
    if (requestId !== audioRequestId || activeWord?.word !== word) return;
    currentAudio = null;
    $("soundHint").textContent = "真人录音服务暂不可用";
    showToast("无法获取真人录音，请检查网络后重试。");
  }
}

function revealAnswer(message = "参考拼写：") {
  if (!activeWord) return;
  checked = true;
  $("feedback").textContent = `${message} ${activeWord.word}`;
  $("feedback").className = "feedback feedback-neutral";
  renderCard();
  $("feedback").textContent = `${message} ${activeWord.word}`;
  $("feedback").className = "feedback feedback-neutral";
}

function markMastered() {
  const book = currentBook();
  if (!activeWord || !book || book.learnedIds.includes(activeWord.id)) return;
  const today = localDate();
  book.learnedIds.push(activeWord.id);
  book.learnedDates[today] = Number(book.learnedDates[today] || 0) + 1;
  book.skippedIds = book.skippedIds.filter((id) => id !== activeWord.id);
  save();
  chooseNext();
  render();
}

$("importButton").addEventListener("click", () => $("importFile").click());
$("importFile").addEventListener("change", async (event) => {
  const files = Array.from(event.target.files ?? []);
  if (!files.length) return;
  const added = [];
  const errors = [];
  for (const file of files) {
    try {
      const words = parseWordImport(await file.text(), file.name);
      added.push(createBook(crypto.randomUUID(), file.name, words));
    } catch (error) {
      errors.push(`${file.name}: ${error instanceof Error ? error.message : "无法读取"}`);
    }
  }
  if (added.length) {
    state.books.push(...added);
    state.activeBookId = added.at(-1).id;
    activeWord = null;
    chooseNext(false);
    save();
    render();
  }
  if (errors.length) showToast(errors.join("；"));
  else showToast(`已添加 ${added.length} 本词书。`);
  event.target.value = "";
});

$("bookSelect").addEventListener("change", (event) => {
  stopPronunciation();
  state.activeBookId = event.target.value;
  const book = currentBook();
  activeWord = book.words.find((word) =>
    word.id === book.currentId &&
    !book.learnedIds.includes(word.id) &&
    !book.skippedIds.includes(word.id)
  ) ?? null;
  checked = false;
  if (!activeWord) chooseNext(false);
  save();
  render();
});

$("studyMode").addEventListener("click", () => setMode("study"));
$("wrongMode").addEventListener("click", () => setMode("wrong"));
$("dailyGoal").addEventListener("change", (event) => {
  const value = Number(event.target.value);
  if (!Number.isInteger(value) || value < 1 || value > 500) {
    event.target.value = state.dailyGoal;
    showToast("每日目标请设置为 1 到 500 之间的整数。");
    return;
  }
  state.dailyGoal = value;
  save();
  renderStats();
});

$("speakButton").addEventListener("click", speakWord);
$("wrongToggle").addEventListener("click", () => {
  const book = currentBook();
  if (!book || !activeWord) return;
  const key = wrongWordKey(book.id, activeWord.id);
  if (state.wrongBook.includes(key)) {
    state.wrongBook = state.wrongBook.filter((item) => item !== key);
    showToast("已从错词本移除。");
  } else {
    state.wrongBook.push(key);
    showToast("已加入错词本。");
  }
  save();
  render();
});
$("showAnswerButton").addEventListener("click", () => revealAnswer("参考拼写："));
$("spellingForm").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!activeWord || checked) return;
  const answer = $("spellingInput").value;
  if (matchesSpelling(answer, activeWord.word)) {
    revealAnswer("拼写正确！");
    $("feedback").className = "feedback feedback-correct";
    $("answerActions").querySelector("p").textContent = "拼写正确！记住这个词了吗？";
  } else {
    revealAnswer("再看看正确拼写：");
    $("feedback").className = "feedback feedback-incorrect";
    $("answerActions").querySelector("p").textContent = "没关系，多看一眼就记住了。";
  }
});

$("masteredButton").addEventListener("click", markMastered);
$("skipButton").addEventListener("click", () => {
  const book = currentBook();
  if (!activeWord || !book) return;
  book.skippedIds = [...new Set([...book.skippedIds, activeWord.id])];
  save();
  chooseNext();
  render();
});
$("restartButton").addEventListener("click", () => {
  const book = currentBook();
  if (!book) return;
  book.skippedIds = [];
  activeWord = null;
  chooseNext(false);
  render();
});

const initialBook = currentBook();
activeWord = initialBook?.words.find((word) =>
  word.id === initialBook.currentId &&
  !initialBook.learnedIds.includes(word.id) &&
  !initialBook.skippedIds.includes(word.id)
) ?? null;
if (!activeWord) chooseNext(false);
render();
