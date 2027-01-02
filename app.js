const STORAGE_KEY = "monojog-courses-v1";
const LEGACY_DEFAULT_COURSE_ID = "shared-grammar-course";
const appContent = document.querySelector("#app-content");
const modal = document.querySelector("#course-modal");
const courseForm = document.querySelector("#course-form");
const titleInput = document.querySelector("#course-title");
const playlistInput = document.querySelector("#playlist-url");
const courseSourceInput = document.querySelector("#course-source");
const lessonLinksInput = document.querySelector("#lesson-links");
const lessonLinksWrap = document.querySelector("#lesson-links-wrap");
const playlistUrlLabel = document.querySelector("#playlist-url-label");
const formError = document.querySelector("#form-error");
const breadcrumb = document.querySelector("#breadcrumb");
const sidebar = document.querySelector("#sidebar");
const installButton = document.querySelector("#install-app");
const signInButton = document.querySelector("#sign-in-button");
const signOutButton = document.querySelector("#sign-out-button");
const cloudStatus = document.querySelector("#cloud-status");
const accountEmail = document.querySelector("#account-email");

let courses = loadCourses();
let activeCourseId = null;
let player = null;
let playerReady = false;
let playbackTimer = null;
let playbackSaveTimer = null;
let currentVideoIndex = 0;
let playlistVideoIds = [];
let pendingResume = null;
let requestedResumeIndex = null;
let focusMode = false;
let installPrompt = null;
let fullscreenControlsTimer = null;
let firebaseAuth = null;
let firestore = null;
let currentUser = null;
let cloudSyncReady = false;
let cloudSyncTimer = null;
let pendingCloudCourseIds = new Set();
let cloudStatusMessage = "এই browser-এ সেভ";

document.querySelector("#today-date").textContent = new Intl.DateTimeFormat("bn-BD", {
  weekday: "long",
  day: "numeric",
  month: "long",
}).format(new Date());

function loadCourses() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    const savedCourses = Array.isArray(saved)
      ? saved.filter((course) =>
          course &&
          typeof course.id === "string" &&
          course.id !== LEGACY_DEFAULT_COURSE_ID &&
          typeof course.title === "string" &&
          (typeof course.playlistId === "string" || (Array.isArray(course.lessonIds) && course.lessonIds.length)) &&
          Array.isArray(course.completed),
        )
      : [];
    return savedCourses;
  } catch (error) {
    console.error("Could not load saved courses.", error);
    return [];
  }
}

function saveCourses(courseId = null) {
  if (courseId) {
    const changedCourse = courses.find((course) => course.id === courseId);
    if (changedCourse) changedCourse.updatedAt = Date.now();
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(courses));
  } catch (error) {
    console.error("Could not save courses.", error);
    showToast("কোর্সটি সেভ করা যায়নি। ব্রাউজারের স্টোরেজ পরীক্ষা করুন।");
  }
  scheduleCloudSave(courseId);
}

function getPlaylistId(value) {
  const input = value.trim();
  if (/^[A-Za-z0-9_-]{10,}$/.test(input)) return input;

  try {
    const url = new URL(input);
    const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    if (hostname !== "youtube.com" && hostname !== "m.youtube.com" && hostname !== "music.youtube.com" && hostname !== "youtu.be") {
      return null;
    }
    const playlistId = url.searchParams.get("list");
    return playlistId && /^[A-Za-z0-9_-]{10,}$/.test(playlistId) ? playlistId : null;
  } catch {
    return null;
  }
}

function getYouTubeVideoId(value) {
  const input = value.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(input)) return input;

  try {
    const url = new URL(input);
    const hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    if (hostname === "youtu.be") {
      const videoId = url.pathname.slice(1).split("/")[0];
      return /^[A-Za-z0-9_-]{11}$/.test(videoId) ? videoId : null;
    }
    if (hostname === "youtube.com" || hostname === "m.youtube.com" || hostname === "music.youtube.com") {
      const videoId = url.searchParams.get("v");
      if (videoId && /^[A-Za-z0-9_-]{11}$/.test(videoId)) return videoId;
      const parts = url.pathname.split("/").filter(Boolean);
      if ((parts[0] === "embed" || parts[0] === "shorts") && /^[A-Za-z0-9_-]{11}$/.test(parts[1] || "")) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }
  return null;
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function renderDashboard() {
  destroyYouTubePlayer();
  document.body.classList.remove("focus-mode");
  focusMode = false;
  breadcrumb.innerHTML = "আমার শেখা <span>/</span> ড্যাশবোর্ড";
  const completedCourses = courses.filter(
    (course) => course.videoCount > 0 && course.completed.length >= course.videoCount,
  ).length;
  const totalLessons = courses.reduce((total, course) => total + (course.videoCount || 0), 0);
  const completedLessons = courses.reduce((total, course) => total + course.completed.length, 0);

  appContent.innerHTML = `
    <section class="welcome-row">
      <div class="welcome-copy">
        <p class="eyebrow">শেখার জন্য সুন্দর একটা দিন</p>
        <h1>আজ কী শিখবে?</h1>
        <p>নিজের গতিতে শেখো, মনোযোগ থাকুক শুধু শেখায়।</p>
      </div>
      <button class="button button-primary" type="button" data-action="add-course">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
        কোর্স যোগ করুন
      </button>
    </section>
    <section class="stats-row" aria-label="শেখার পরিসংখ্যান">
      <article class="stat-card">
        <span class="stat-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21V5.5Z" /><path d="M4 6v15m4-14h8" /></svg></span>
        <span><strong class="stat-number">${courses.length.toLocaleString("bn-BD")}</strong><span class="stat-label">চলমান কোর্স</span></span>
      </article>
      <article class="stat-card">
        <span class="stat-icon orange"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg></span>
        <span><strong class="stat-number">${completedLessons.toLocaleString("bn-BD")}${totalLessons ? `/${totalLessons.toLocaleString("bn-BD")}` : ""}</strong><span class="stat-label">শেষ করা লেসন</span></span>
      </article>
      <article class="stat-card">
        <span class="stat-icon blue"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9L12 3Z" /></svg></span>
        <span><strong class="stat-number">${completedCourses.toLocaleString("bn-BD")}</strong><span class="stat-label">সম্পন্ন কোর্স</span></span>
      </article>
    </section>
    <section aria-labelledby="courses-heading">
      <div class="section-heading">
        <h2 id="courses-heading">তোমার কোর্স</h2>
        <span class="course-count">${courses.length.toLocaleString("bn-BD")} টি কোর্স</span>
      </div>
      ${
        courses.length
          ? `<div class="course-grid">${courses.map(renderCourseCard).join("")}</div>`
          : `<div class="empty-state">
              <div>
                <span class="empty-illustration"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H20v17H7.5A2.5 2.5 0 0 0 5 21V4.5Z" /><path d="M5 5v16m5-15h6" /><path d="m13 10 4 2.5-4 2.5v-5Z" /></svg></span>
                <h3>তোমার শেখার জায়গাটা খালি</h3>
                <p>Google দিয়ে sign in করে প্রথম YouTube playlist যোগ করো। ভিডিও দেখো, অগ্রগতি রাখো—বাকি distraction থাকুক বাইরে।</p>
                <button class="button button-primary" type="button" data-action="add-course">প্রথম কোর্স যোগ করো</button>
              </div>
            </div>`
      }
    </section>
    <aside class="tip-banner">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6m-5 3h4m-2-19a7 7 0 0 0-4 12.75c.5.35 1 1.25 1 2.25h6c0-1 .5-1.9 1-2.25A7 7 0 0 0 12 2Z" /></svg>
      <p><strong>ছোট্ট টিপ:</strong> playlist-টি Public বা Unlisted রাখলে এখানে ভিডিও চালানো যাবে।</p>
    </aside>`;
}

function renderCourseCard(course, index) {
  const total = course.videoCount || 0;
  const completed = course.completed.length;
  const percent = total ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  const lessonText = total ? `${total.toLocaleString("bn-BD")} টি ভিডিও` : "ভিডিও লোড হলে লেসন দেখা যাবে";
  return `
    <article class="course-card">
      <div class="course-cover tone-${index % 4}">
        <span class="cover-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m8 5 12 7-12 7V5Z" /></svg></span>
        <span class="cover-tag">YouTube playlist</span>
        <span class="cover-decoration" aria-hidden="true"></span>
      </div>
      <div class="course-info">
        <h3 title="${escapeHtml(course.title)}">${escapeHtml(course.title)}</h3>
        <div class="course-meta"><span>${lessonText}</span><span>${percent.toLocaleString("bn-BD")}% শেষ</span></div>
        <div class="progress-track" aria-label="${percent}% সম্পন্ন"><div class="progress-fill" style="width:${percent}%"></div></div>
        <div class="course-card-footer">
          <span>${completed.toLocaleString("bn-BD")} টি লেসন শেষ</span>
          <button class="continue-link" type="button" data-action="open-course" data-id="${escapeHtml(course.id)}">শেখা চালিয়ে যাও <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg></button>
        </div>
      </div>
    </article>`;
}

function openModal() {
  if (!currentUser || !cloudSyncReady) {
    showToast(currentUser
      ? "Course যোগ করার আগে Firebase online sync চালু হতে হবে।"
      : "Course যোগ করতে আগে Google দিয়ে sign in করুন।");
    return;
  }
  modal.hidden = false;
  formError.textContent = "";
  updateCourseSourceFields();
  titleInput.focus();
}

function closeModal() {
  modal.hidden = true;
  courseForm.reset();
  formError.textContent = "";
  updateCourseSourceFields();
}

function updateCourseSourceFields() {
  const isLinks = courseSourceInput.value === "links";
  lessonLinksWrap.hidden = !isLinks;
  playlistInput.closest(".input-wrap").hidden = isLinks;
  playlistUrlLabel.hidden = isLinks;
  playlistInput.required = !isLinks;
  lessonLinksInput.required = isLinks;
}

function createCourse(event) {
  event.preventDefault();
  if (!currentUser || !cloudSyncReady) {
    closeModal();
    showToast("Course যোগ করতে Google sign-in ও online sync চালু করুন।");
    return;
  }
  const source = courseSourceInput.value;
  let playlistId = null;
  let lessonIds = [];

  if (source === "playlist") {
    playlistId = getPlaylistId(playlistInput.value);
    if (!playlistId) {
      formError.textContent = "সঠিক YouTube playlist লিংক দিন। লিংকে list= আইডি থাকতে হবে।";
      playlistInput.focus();
      return;
    }
    if (courses.some((course) => course.playlistId === playlistId)) {
      formError.textContent = "এই playlist-টি তোমার কোর্সে আগে থেকেই আছে।";
      playlistInput.focus();
      return;
    }
  } else {
    lessonIds = [...new Set(
      lessonLinksInput.value
        .split(/\r?\n/)
        .map((line) => getYouTubeVideoId(line))
        .filter(Boolean),
    )];
    if (lessonIds.length < 2) {
      formError.textContent = "কমপক্ষে দুইটি সঠিক YouTube video লিংক দিন।";
      lessonLinksInput.focus();
      return;
    }
    const sameLessonCourse = courses.find((course) =>
      Array.isArray(course.lessonIds) &&
      course.lessonIds.join(",") === lessonIds.join(","),
    );
    if (sameLessonCourse) {
      formError.textContent = "এই লিংকগুলোর কোর্সটি আগে থেকেই আছে।";
      lessonLinksInput.focus();
      return;
    }
  }

  const course = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    playlistId,
    lessonIds,
    title: titleInput.value.trim() || "আমার নতুন কোর্স",
    completed: [],
    videoCount: 0,
  };
  courses.unshift(course);
  saveCourses(course.id);
  closeModal();
  renderDashboard();
  openCourse(course.id);
}

function openCourse(courseId) {
  const course = courses.find((item) => item.id === courseId);
  if (!course) return;
  destroyYouTubePlayer();
  activeCourseId = course.id;
  pendingResume = getSavedPlayback(course);
  requestedResumeIndex = null;
  currentVideoIndex = pendingResume ? pendingResume.videoIndex : 0;
  playlistVideoIds = [];
  focusMode = false;
  document.body.classList.remove("focus-mode");
  breadcrumb.innerHTML = `আমার শেখা <span>/</span> ${escapeHtml(course.title)}`;
  appContent.innerHTML = `
    <section class="lesson-view">
      <button class="course-back" type="button" data-action="home"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6M9 12h11" /></svg>আমার কোর্সে ফিরুন</button>
      <div class="lesson-heading">
        <div><p class="eyebrow">তোমার শেখার জায়গা</p><h1>${escapeHtml(course.title)}</h1><p>একটি ভিডিও, একটি লেসন। নিজের গতিতে এগিয়ে যাও।</p></div>
        <button class="button focus-toggle" type="button" data-action="toggle-focus"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3" /></svg>ফোকাস মোড</button>
      </div>
      <div class="lesson-layout">
        <div class="player-column">
          <div class="player-stage">
            <div class="player-frame">
              <div id="youtube-player"></div>
              <div class="youtube-link-blocker" aria-hidden="true"></div>
              <div class="youtube-controls-blocker" aria-hidden="true"></div>
              <div class="youtube-endscreen-blocker" id="youtube-endscreen-blocker" aria-hidden="true" hidden></div>
              <div class="player-end-overlay" id="player-end-overlay" role="status" hidden>
                <strong>ভিডিও শেষ</strong>
                <span>পরের লেসন বেছে নিতে playlist-এর তালিকা ব্যবহার করুন।</span>
              </div>
            </div>
            <div class="fullscreen-reveal-zone" data-action="show-fullscreen-controls" aria-hidden="true"></div>
            <div class="custom-controls" role="group" aria-label="ভিডিও নিয়ন্ত্রণ">
              <button class="player-control" id="playback-toggle" type="button" data-action="toggle-playback" aria-label="ভিডিও চালান" disabled>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 12 7-12 7V5Z" /></svg>
              </button>
              <span class="playback-time" id="playback-current">0:00</span>
              <input class="playback-seek" id="playback-seek" type="range" min="0" max="1000" value="0" aria-label="ভিডিওর অবস্থান" disabled />
              <span class="playback-time" id="playback-duration">0:00</span>
              <button class="player-control" id="mute-toggle" type="button" data-action="toggle-mute" aria-label="শব্দ বন্ধ করুন" disabled>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6l-5 4H4Z" /><path d="M17 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12" /></svg>
              </button>
              <button class="player-control" id="fullscreen-toggle" type="button" data-action="toggle-fullscreen" aria-label="ভিডিও fullscreen করুন">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3" /></svg>
              </button>
            </div>
          </div>
          <p class="player-error" id="player-error" role="status"></p>
          <div class="lesson-caption">
            <div class="current-lesson"><small id="current-lesson-label">ভিডিও লোড হচ্ছে...</small><strong id="current-lesson-title">তোমার কোর্সের ভিডিও</strong></div>
            <button class="button complete-button" id="complete-button" type="button" data-action="complete-lesson" disabled>লেসন শেষ করেছি</button>
          </div>
        </div>
        <aside>
          <div class="lesson-list-panel">
            <div class="lesson-list-head"><h2>কোর্সের লেসন</h2><span id="lesson-count">লোড হচ্ছে</span></div>
            <div class="lesson-list" id="lesson-list"><div class="lesson-empty">তোমার playlist থেকে ভিডিওগুলো আনা হচ্ছে...</div></div>
          </div>
          <div class="learning-tip"><strong>মনোযোগ ধরে রাখো</strong><p>তোমার ভিডিওর অবস্থান এই browser-এ সেভ হয়। পরে কোর্স খুললে আগের জায়গা থেকেই চালু হবে।</p></div>
        </aside>
      </div>
    </section>`;
  loadYouTubePlayer(course);
    bindFullscreenRevealZone();
}

function getSavedPlayback(course) {
  const playback = course.playback;
  if (
    !playback ||
    typeof playback.videoId !== "string" ||
    !Number.isInteger(playback.videoIndex) ||
    playback.videoIndex < 0 ||
    !Number.isFinite(playback.seconds) ||
    playback.seconds <= 0
  ) {
    return null;
  }
  return playback;
}

function loadYouTubePlayer(course) {
  const playlistId = course.playlistId;
  const lessonIds = Array.isArray(course.lessonIds) ? course.lessonIds : [];
  const initialize = () => {
    if (!window.YT || !window.YT.Player || !document.querySelector("#youtube-player")) return;
    player = new window.YT.Player("youtube-player", {
      width: "100%",
      height: "100%",
      playerVars: {
        ...(playlistId ? { listType: "playlist", list: playlistId } : {}),
        ...(lessonIds.length ? { playlist: lessonIds.join(",") } : {}),
        controls: 0,
        rel: 0,
        playsinline: 1,
        iv_load_policy: 3,
      },
      events: {
        onReady: (event) => {
          playerReady = true;
          document.querySelectorAll(".player-control, #playback-seek").forEach((control) => {
            control.disabled = false;
          });
          if (lessonIds.length) {
            event.target.loadPlaylist({
              playlist: lessonIds,
              index: pendingResume ? pendingResume.videoIndex : 0,
            });
          } else {
            event.target.loadPlaylist({
              list: playlistId,
              listType: "playlist",
              index: pendingResume ? pendingResume.videoIndex : 0,
            });
          }
          window.setTimeout(refreshPlaylist, 900);
          playbackTimer = window.setInterval(updatePlaybackControls, 500);
          playbackSaveTimer = window.setInterval(() => {
            if (pendingResume) tryResumePlayback();
            else savePlaybackPosition();
          }, 5000);
        },
        onStateChange: (event) => {
          refreshPlaylist();
          if (event.data === window.YT.PlayerState.ENDED) {
            setPlayerEndOverlay(true);
            player.stopVideo();
            updatePlaybackControls(event.data);
            return;
          }
          if (event.data === window.YT.PlayerState.BUFFERING || event.data === window.YT.PlayerState.PLAYING) {
            setPlayerEndOverlay(false);
          }
          updatePlaybackControls(event.data);
          if (pendingResume) tryResumePlayback();
          else savePlaybackPosition();
        },
        onError: handlePlayerError,
      },
    });
  };

  if (window.YT && window.YT.Player) {
    initialize();
    return;
  }
  window.onYouTubeIframeAPIReady = initialize;
  if (!document.querySelector('script[data-youtube-api]')) {
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.dataset.youtubeApi = "true";
    script.onerror = () => showPlayerError("YouTube player লোড করা যায়নি। ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করো।");
    document.head.append(script);
  }
}

function destroyYouTubePlayer() {
  savePlaybackPosition();
  if (playbackTimer !== null) {
    window.clearInterval(playbackTimer);
    playbackTimer = null;
  }
  if (playbackSaveTimer !== null) {
    window.clearInterval(playbackSaveTimer);
    playbackSaveTimer = null;
  }
  if (player) player.destroy();
  player = null;
  playerReady = false;
  pendingResume = null;
  requestedResumeIndex = null;
}

function refreshPlaylist() {
  if (!player || activeCourseId === null) return;
  const ids = player.getPlaylist();
  if (Array.isArray(ids) && ids.length) {
    playlistVideoIds = ids;
    const selectedIndex = player.getPlaylistIndex();
    if (Number.isInteger(selectedIndex) && selectedIndex >= 0) currentVideoIndex = selectedIndex;
    const course = courses.find((item) => item.id === activeCourseId);
    if (course) {
      course.videoCount = ids.length;
      course.completed = course.completed.filter((index) => index >= 0 && index < ids.length);
      saveCourses(course.id);
    }
    renderLessonList();
    updateCurrentLesson();
  }
}

function savePlaybackPosition() {
  if (!playerReady || !player || activeCourseId === null || pendingResume) return;
  const videoData = player.getVideoData();
  const videoIndex = player.getPlaylistIndex();
  const seconds = player.getCurrentTime();
  if (!videoData.video_id || !Number.isInteger(videoIndex) || videoIndex < 0 || seconds <= 0) return;

  const course = courses.find((item) => item.id === activeCourseId);
  if (!course) return;
  course.playback = {
    videoId: videoData.video_id,
    videoIndex,
    seconds: Math.floor(seconds),
  };
  saveCourses(course.id);
}

function tryResumePlayback() {
  if (!pendingResume || !playerReady || !player || !playlistVideoIds.length) return;
  const resumeIndex = playlistVideoIds.indexOf(pendingResume.videoId);
  if (resumeIndex < 0) {
    pendingResume = null;
    requestedResumeIndex = null;
    showToast("আগের ভিডিওটি playlist-এ নেই। প্রথম ভিডিও থেকে শুরু হচ্ছে।");
    return;
  }

  if (player.getPlaylistIndex() !== resumeIndex) {
    if (requestedResumeIndex !== resumeIndex) {
      requestedResumeIndex = resumeIndex;
      player.playVideoAt(resumeIndex);
    }
    return;
  }

  if (player.getVideoData().video_id !== pendingResume.videoId) return;
  const duration = player.getDuration();
  if (duration <= 0) return;

  player.seekTo(Math.min(pendingResume.seconds, Math.max(0, duration - 1)), true);
  currentVideoIndex = resumeIndex;
  pendingResume = null;
  requestedResumeIndex = null;
  renderLessonList();
  updateCurrentLesson();
  showToast("আগের জায়গা থেকে চালু হচ্ছে।");
}

function formatPlayerTime(seconds) {
  const totalSeconds = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

function updatePlaybackControls(state) {
  if (!playerReady || !player) return;
  const duration = player.getDuration();
  const elapsed = player.getCurrentTime();
  const playbackState = Number.isInteger(state) ? state : player.getPlayerState();
  const endScreenBlocker = document.querySelector("#youtube-endscreen-blocker");
  if (endScreenBlocker) {
    const endScreenLeadTime = Math.min(20, Math.max(5, duration * 0.1));
    const shouldBlockEndScreen =
      playbackState === window.YT.PlayerState.ENDED ||
      (duration > 0 && elapsed >= duration - endScreenLeadTime);
    endScreenBlocker.hidden = !shouldBlockEndScreen;
  }

  const toggle = document.querySelector("#playback-toggle");
  const currentTime = document.querySelector("#playback-current");
  const durationLabel = document.querySelector("#playback-duration");
  const seek = document.querySelector("#playback-seek");
  const muteToggle = document.querySelector("#mute-toggle");
  if (!toggle || !currentTime || !durationLabel || !seek || !muteToggle) return;

  const isPlaying = playbackState === window.YT.PlayerState.PLAYING;
  toggle.setAttribute("aria-label", isPlaying ? "ভিডিও থামান" : "ভিডিও চালান");
  toggle.innerHTML = isPlaying
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5h3v14H8zm6 0h3v14h-3z" /></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 12 7-12 7V5Z" /></svg>';
  currentTime.textContent = formatPlayerTime(elapsed);
  durationLabel.textContent = formatPlayerTime(duration);
  if (duration > 0 && document.activeElement !== seek) {
    seek.value = String(Math.round((elapsed / duration) * 1000));
  }

  const isMuted = player.isMuted();
  muteToggle.setAttribute("aria-label", isMuted ? "শব্দ চালু করুন" : "শব্দ বন্ধ করুন");
  muteToggle.innerHTML = isMuted
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6l-5 4H4Z" /><path d="m17 9 5 6m0-6-5 6" /></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6l-5 4H4Z" /><path d="M17 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12" /></svg>';
}

function renderLessonList() {
  const list = document.querySelector("#lesson-list");
  const count = document.querySelector("#lesson-count");
  if (!list || !count) return;
  count.textContent = `${playlistVideoIds.length.toLocaleString("bn-BD")} টি ভিডিও`;
  const course = courses.find((item) => item.id === activeCourseId);
  list.innerHTML = playlistVideoIds.map((videoId, index) => {
    const isActive = index === currentVideoIndex;
    const isCompleted = course && course.completed.includes(index);
    return `<button class="lesson-item${isActive ? " active" : ""}${isCompleted ? " completed" : ""}" type="button" data-action="play-lesson" data-index="${index}" aria-current="${isActive ? "true" : "false"}">
      <span class="lesson-number">${isCompleted ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>' : String(index + 1).padStart(2, "0")}</span>
      <span class="lesson-name">ভিডিও ${String(index + 1).padStart(2, "0")}</span>
    </button>`;
  }).join("");
}

function updateCurrentLesson() {
  const course = courses.find((item) => item.id === activeCourseId);
  const title = document.querySelector("#current-lesson-title");
  const label = document.querySelector("#current-lesson-label");
  const completeButton = document.querySelector("#complete-button");
  if (!title || !label || !completeButton) return;
  const videoData = player && player.getVideoData ? player.getVideoData() : {};
  title.textContent = videoData.title || `ভিডিও ${String(currentVideoIndex + 1).padStart(2, "0")}`;
  label.textContent = `লেসন ${String(currentVideoIndex + 1).padStart(2, "0")} / ${playlistVideoIds.length.toLocaleString("bn-BD")}`;
  const isComplete = course && course.completed.includes(currentVideoIndex);
  completeButton.disabled = !playlistVideoIds.length;
  completeButton.classList.toggle("done", Boolean(isComplete));
  completeButton.textContent = isComplete ? "✓ লেসন সম্পন্ন" : "লেসন শেষ করেছি";
}

function handlePlayerError(event) {
  const messages = {
    2: "এই playlist লিংকটি সঠিক নয়। লিংকটি যাচাই করে আবার যোগ করো।",
    5: "এই ভিডিওটি চালানো যাচ্ছে না। অন্য ভিডিও বেছে দেখো।",
    100: "ভিডিওটি পাওয়া যায়নি বা সেটি private করা হয়েছে।",
    101: "ভিডিওটির মালিক embedded player-এ চালানো বন্ধ রেখেছেন।",
    150: "ভিডিওটির মালিক embedded player-এ চালানো বন্ধ রেখেছেন।",
    153: "YouTube ভিডিও চালাতে পারেনি। সাইটটি file:// থেকে খুলে থাকলে start.bat চালিয়ে localhost দিয়ে খুলো।",
  };
  showPlayerError(messages[event.data] || "ভিডিও চালানো যায়নি। playlist-টি Public বা Unlisted আছে কি না দেখো।");
}

function showPlayerError(message) {
  const error = document.querySelector("#player-error");
  if (error) error.textContent = message;
  const list = document.querySelector("#lesson-list");
  const count = document.querySelector("#lesson-count");
  if (list && !playlistVideoIds.length) {
    list.innerHTML = '<div class="lesson-empty">ভিডিও তালিকা পাওয়া যায়নি। playlist-টি Public বা Unlisted কি না এবং লিংকটি ঠিক আছে কি না যাচাই করো।</div>';
    count.textContent = "লোড হয়নি";
  }
}

function setPlayerEndOverlay(isVisible) {
  const overlay = document.querySelector("#player-end-overlay");
  if (overlay) overlay.hidden = !isVisible;
}

function playLesson(index) {
  if (!player || !Number.isInteger(index) || index < 0 || index >= playlistVideoIds.length) return;
  savePlaybackPosition();
  currentVideoIndex = index;
  player.playVideoAt(index);
  renderLessonList();
  updateCurrentLesson();
}

function completeCurrentLesson() {
  const course = courses.find((item) => item.id === activeCourseId);
  if (!course || !playlistVideoIds.length) return;
  if (!course.completed.includes(currentVideoIndex)) course.completed.push(currentVideoIndex);
  saveCourses(course.id);
  renderLessonList();
  updateCurrentLesson();
}

function showToast(message) {
  const toast = document.createElement("div");
  toast.className = "toast-message";
  toast.textContent = message;
  toast.style.cssText = "position:fixed;z-index:20;right:20px;bottom:20px;max-width:340px;padding:12px 16px;border-radius:9px;background:#24382c;color:#fff;box-shadow:0 8px 30px #0002;font-size:12px";
  document.body.append(toast);
  window.setTimeout(() => toast.remove(), 4200);
}

function updateAuthControls() {
  signInButton.hidden = Boolean(currentUser);
  signOutButton.hidden = !currentUser;
  signInButton.disabled = !firebaseAuth;
  accountEmail.hidden = !currentUser;
  accountEmail.textContent = currentUser ? currentUser.email || "Google account" : "";
  cloudStatus.textContent = cloudStatusMessage;
}

function scheduleCloudSave(courseId = null) {
  if (!currentUser || !cloudSyncReady || !firestore) return;
  if (courseId) pendingCloudCourseIds.add(courseId);
  else courses.forEach((course) => pendingCloudCourseIds.add(course.id));
  if (!pendingCloudCourseIds.size) return;
  if (cloudSyncTimer !== null) window.clearTimeout(cloudSyncTimer);
  cloudSyncTimer = window.setTimeout(() => {
    cloudSyncTimer = null;
    flushCloudSave();
  }, 700);
}

async function flushCloudSave() {
  if (!currentUser || !cloudSyncReady || !firestore || !pendingCloudCourseIds.size) return;
  const userId = currentUser.uid;
  const courseIds = [...pendingCloudCourseIds];
  pendingCloudCourseIds.clear();
  const collection = firestore.collection("users").doc(userId).collection("courses");
  try {
    await Promise.all(courseIds.map((id) => {
      const course = courses.find((item) => item.id === id);
      return course ? collection.doc(course.id).set(course) : Promise.resolve();
    }));
    if (currentUser && currentUser.uid === userId) {
      cloudStatusMessage = "আপনার Gmail-এ online সেভ হচ্ছে";
      updateAuthControls();
    }
  } catch (error) {
    console.error("Could not sync courses to Firestore.", error);
    courseIds.forEach((id) => pendingCloudCourseIds.add(id));
    if (currentUser && currentUser.uid === userId) {
      cloudStatusMessage = "Online save হয়নি—Firebase settings দেখুন";
      updateAuthControls();
      showToast("অনলাইনে সেভ হয়নি। Firestore চালু ও rules ঠিক আছে কি না যাচাই করুন।");
    }
  }
}

function mergeCourseLists(localCourses, cloudCourses) {
  const mergedByPlaylist = new Map();
  for (const course of cloudCourses) {
    if (course && typeof course.id === "string" && typeof course.title === "string" &&
        (typeof course.playlistId === "string" || (Array.isArray(course.lessonIds) && course.lessonIds.length)) &&
        Array.isArray(course.completed)) {
      const sourceKey = course.playlistId || `links:${course.lessonIds.join(",")}`;
      mergedByPlaylist.set(sourceKey, course);
    }
  }
  for (const localCourse of localCourses) {
    const sourceKey = localCourse.playlistId || `links:${(localCourse.lessonIds || []).join(",")}`;
    const cloudCourse = mergedByPlaylist.get(sourceKey);
    if (!cloudCourse) {
      mergedByPlaylist.set(sourceKey, localCourse);
      continue;
    }
    const localIsNewer = (localCourse.updatedAt || 0) > (cloudCourse.updatedAt || 0);
    const newestCourse = localIsNewer ? localCourse : cloudCourse;
    mergedByPlaylist.set(sourceKey, {
      ...newestCourse,
      id: cloudCourse.id,
      completed: [...new Set([...cloudCourse.completed, ...localCourse.completed])]
        .filter((index) => Number.isInteger(index) && index >= 0),
      videoCount: Math.max(cloudCourse.videoCount || 0, localCourse.videoCount || 0),
      updatedAt: Math.max(cloudCourse.updatedAt || 0, localCourse.updatedAt || 0),
    });
  }
  return [...mergedByPlaylist.values()];
}

async function handleAuthStateChange(user) {
  const activeCourse = courses.find((course) => course.id === activeCourseId);
  const activePlaylistId = activeCourse?.playlistId;
  const activeLessonIds = activeCourse?.lessonIds;
  if (user && !currentUser) savePlaybackPosition();
  currentUser = user;
  cloudSyncReady = false;

  if (!user) {
    cloudStatusMessage = "এই browser-এ সেভ";
    pendingCloudCourseIds.clear();
    updateAuthControls();
    return;
  }

  cloudStatusMessage = "আপনার কোর্স online থেকে আনা হচ্ছে...";
  updateAuthControls();
  try {
    const snapshot = await firestore.collection("users").doc(user.uid).collection("courses").get();
    if (!currentUser || currentUser.uid !== user.uid) return;
    const legacyDefault = snapshot.docs.find((document) => document.id === LEGACY_DEFAULT_COURSE_ID);
    if (legacyDefault) await legacyDefault.ref.delete();
    const cloudCourses = snapshot.docs.filter((document) => document.id !== LEGACY_DEFAULT_COURSE_ID).map((document) => ({
      ...document.data(),
      id: document.id,
    }));
    courses = mergeCourseLists(courses, cloudCourses);
    cloudSyncReady = true;
    cloudStatusMessage = "Gmail account-এ online sync চালু";
    saveCourses();
    if (activePlaylistId || activeLessonIds) {
      const matchingCourse = courses.find((course) =>
        activePlaylistId
          ? course.playlistId === activePlaylistId
          : Array.isArray(course.lessonIds) &&
            course.lessonIds.join(",") === activeLessonIds.join(","),
      );
      activeCourseId = matchingCourse ? matchingCourse.id : null;
    }
    if (activeCourseId) {
      renderLessonList();
      updateCurrentLesson();
    } else {
      renderDashboard();
    }
    updateAuthControls();
    showToast("Gmail account-এর কোর্স ও progress sync হয়েছে।");
  } catch (error) {
    console.error("Could not load courses from Firestore.", error);
    cloudStatusMessage = "Online sync চালু হয়নি—Firebase setup দেখুন";
    updateAuthControls();
    showToast("Cloud data লোড হয়নি। Google sign-in ও Firestore settings যাচাই করুন।");
  }
}

function initializeFirebase() {
  const firebase = window.firebase;
  if (!window.MONOJOG_FIREBASE_CONFIG) {
    cloudStatusMessage = "নতুন Firebase config অপেক্ষায়";
    updateAuthControls();
    return;
  }
  if (!firebase) {
    console.error("Firebase SDK is unavailable.");
    cloudStatusMessage = "Firebase SDK লোড হয়নি";
    updateAuthControls();
    return;
  }

  try {
    if (!firebase.apps.length) firebase.initializeApp(window.MONOJOG_FIREBASE_CONFIG);
    firebaseAuth = firebase.auth();
    firestore = firebase.firestore();
    firebaseAuth.onAuthStateChanged(handleAuthStateChange, (error) => {
      console.error("Could not read Firebase sign-in state.", error);
      cloudStatusMessage = "Gmail sign-in state লোড হয়নি";
      updateAuthControls();
      showToast("Firebase sign-in চালু করা যায়নি। আবার পেজ খুলে চেষ্টা করুন।");
    });
    updateAuthControls();
  } catch (error) {
    console.error("Could not initialize Firebase.", error);
    cloudStatusMessage = "Firebase setup অসম্পূর্ণ";
    updateAuthControls();
    showToast("Firebase চালু করা যায়নি। project settings যাচাই করুন।");
  }
}

async function signInWithGoogle() {
  if (!firebaseAuth) {
    showToast("Firebase SDK লোড হয়নি। ইন্টারনেট সংযোগ পরীক্ষা করে পেজ reload করুন।");
    return;
  }
  try {
    await firebaseAuth.signInWithPopup(new window.firebase.auth.GoogleAuthProvider());
  } catch (error) {
    console.error("Could not sign in with Google.", error);
    const message = error.code === "auth/unauthorized-domain"
      ? "Firebase Authentication-এর Authorized domains-এ codesheraj.github.io যোগ করুন।"
      : error.code === "auth/operation-not-allowed"
        ? "Firebase Authentication-এ Google provider চালু করুন।"
        : "Google sign-in হয়নি। Firebase Authentication settings যাচাই করুন।";
    showToast(message);
  }
}

async function signOutUser() {
  if (!firebaseAuth) return;
  if (cloudSyncTimer !== null) {
    window.clearTimeout(cloudSyncTimer);
    cloudSyncTimer = null;
    await flushCloudSave();
  }
  try {
    await firebaseAuth.signOut();
  } catch (error) {
    console.error("Could not sign out of Firebase.", error);
    showToast("Sign out করা যায়নি। আবার চেষ্টা করুন।");
  }
}

async function togglePlayerFullscreen() {
  const stage = document.querySelector(".player-stage");
  if (!stage) return;

  const fullscreenElement = document.fullscreenElement || document.webkitFullscreenElement;
  try {
    if (fullscreenElement === stage) {
      const exitFullscreen = document.exitFullscreen || document.webkitExitFullscreen;
      if (exitFullscreen) await exitFullscreen.call(document);
      return;
    }

    const requestFullscreen = stage.requestFullscreen || stage.webkitRequestFullscreen;
    if (!requestFullscreen) {
      showToast("এই browser-এ fullscreen চালু করা যাচ্ছে না।");
      return;
    }
    await requestFullscreen.call(stage);
  } catch (error) {
    console.error("Could not change player fullscreen state.", error);
    showToast("Fullscreen চালু করা যায়নি। আবার চেষ্টা করো।");
  }
}

function updateFullscreenControl() {
  const button = document.querySelector("#fullscreen-toggle");
  if (!button) return;
  const stage = document.querySelector(".player-stage");
  const isFullscreen = Boolean(stage && (document.fullscreenElement === stage || document.webkitFullscreenElement === stage));
  button.setAttribute("aria-label", isFullscreen ? "Fullscreen বন্ধ করুন" : "ভিডিও fullscreen করুন");
  button.innerHTML = isFullscreen
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3v5H3m13-5v5h5M3 16h5v5m8 0v-5h5" /></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3" /></svg>';
  if (isFullscreen) scheduleFullscreenControlsHide();
  else {
    if (fullscreenControlsTimer !== null) window.clearTimeout(fullscreenControlsTimer);
    fullscreenControlsTimer = null;
    if (stage) stage.classList.remove("controls-hidden");
  }
}

function showFullscreenControls() {
  const stage = document.querySelector(".player-stage");
  if (!stage || (document.fullscreenElement !== stage && document.webkitFullscreenElement !== stage)) return;
  stage.classList.remove("controls-hidden");
  scheduleFullscreenControlsHide();
}

function bindFullscreenRevealZone() {
  const zone = document.querySelector(".fullscreen-reveal-zone");
  if (!zone) return;
  zone.addEventListener("pointermove", showFullscreenControls);
  zone.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    showFullscreenControls();
  });
}

function scheduleFullscreenControlsHide() {
  if (fullscreenControlsTimer !== null) window.clearTimeout(fullscreenControlsTimer);
  fullscreenControlsTimer = window.setTimeout(() => {
    const stage = document.querySelector(".player-stage");
    if (!stage) return;
    const isFullscreen = Boolean(document.fullscreenElement === stage || document.webkitFullscreenElement === stage);
    if (isFullscreen) stage.classList.add("controls-hidden");
  }, 3000);
}

document.addEventListener("click", (event) => {
  const target = event.target.closest("[data-action]");
  if (!target) return;
  event.preventDefault();
  const action = target.dataset.action;
  if (action === "show-fullscreen-controls") showFullscreenControls();
  if (action === "add-course") openModal();
  if (action === "close-modal") closeModal();
  if (action === "home") {
    activeCourseId = null;
    renderDashboard();
  }
  if (action === "open-course") openCourse(target.dataset.id);
  if (action === "play-lesson") playLesson(Number(target.dataset.index));
  if (action === "complete-lesson") completeCurrentLesson();
  if (action === "toggle-playback" && playerReady) {
    if (player.getPlayerState() === window.YT.PlayerState.PLAYING) player.pauseVideo();
    else player.playVideo();
  }
  if (action === "toggle-mute" && playerReady) {
    if (player.isMuted()) player.unMute();
    else player.mute();
    updatePlaybackControls();
  }
  if (action === "toggle-fullscreen") togglePlayerFullscreen();
  if (action === "sign-in") signInWithGoogle();
  if (action === "sign-out") signOutUser();
  if (action === "toggle-focus") {
    focusMode = !focusMode;
    document.body.classList.toggle("focus-mode", focusMode);
    target.classList.toggle("active", focusMode);
    target.innerHTML = focusMode
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3" /></svg>ফোকাস মোড বন্ধ করুন'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3" /></svg>ফোকাস মোড';
  }
});

document.addEventListener("fullscreenchange", updateFullscreenControl);
document.addEventListener("webkitfullscreenchange", updateFullscreenControl);
document.addEventListener("mousemove", showFullscreenControls);
document.addEventListener("touchstart", showFullscreenControls, { passive: true });
document.addEventListener("click", showFullscreenControls);
document.addEventListener("keydown", showFullscreenControls);
appContent.addEventListener("change", (event) => {
  if (event.target.id !== "playback-seek" || !playerReady) return;
  const duration = player.getDuration();
  if (duration > 0) {
    player.seekTo((Number(event.target.value) / 1000) * duration, true);
    updatePlaybackControls();
    window.setTimeout(savePlaybackPosition, 250);
  }
});

courseForm.addEventListener("submit", createCourse);
courseSourceInput.addEventListener("change", updateCourseSourceFields);
modal.addEventListener("click", (event) => {
  if (event.target === modal) closeModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeModal();
    sidebar.classList.remove("open");
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") savePlaybackPosition();
});
window.addEventListener("pagehide", savePlaybackPosition);
window.addEventListener("online", () => scheduleCloudSave());
document.querySelector("#menu-toggle").addEventListener("click", () => sidebar.classList.toggle("open"));
document.querySelector(".brand").addEventListener("click", () => {
  activeCourseId = null;
  renderDashboard();
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  installButton.hidden = false;
});

window.addEventListener("appinstalled", () => {
  installPrompt = null;
  installButton.hidden = true;
  showToast("মনোযোগ তোমার মোবাইলে ইনস্টল হয়েছে।");
});

installButton.addEventListener("click", async () => {
  if (!installPrompt) return;
  const prompt = installPrompt;
  installPrompt = null;
  installButton.hidden = true;
  await prompt.prompt();
  const result = await prompt.userChoice;
  if (result.outcome !== "accepted") installButton.hidden = false;
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./sw.js").catch((error) => {
    console.error("Could not register the app service worker.", error);
  });
}
initializeFirebase();
renderDashboard();
