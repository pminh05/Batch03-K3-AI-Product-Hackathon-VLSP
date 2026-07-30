const state = {
  selectedFile: null,
  processing: false,
  knowledgeReady: false,
  documentId: null,
  draftId: null,
  aiDraft: null,
  pageCount: 0,
  parser: null,
  parseStats: null,
  backendAvailable: null,
  studentDocuments: [],
  selectedStudentDocument: null,
  currentSlide: 1,
  currentPdfUrl: null,
  slideCache: new Map(),
  studentLibraryLoaded: false
};

const roleButtons = document.querySelectorAll(".role-button");
const views = document.querySelectorAll(".view");
const fileInput = document.querySelector("#file-input");
const dropzone = document.querySelector("#dropzone");
const selectedFile = document.querySelector("#selected-file");
const fileName = document.querySelector("#file-name");
const fileMeta = document.querySelector("#file-meta");
const processButton = document.querySelector("#process-button");
const pipelineSteps = [...document.querySelectorAll(".pipeline-step")];
const pipelineLines = [...document.querySelectorAll(".pipeline-line")];
const processingNote = document.querySelector("#processing-note p");
const reviewCard = document.querySelector("#review-card");
const regenerateButton = document.querySelector("#regenerate-button");
const approveButton = document.querySelector("#approve-button");
const reviewStatus = document.querySelector("#review-status");
const topicTitle = document.querySelector("#topic-title");
const topicSummary = document.querySelector("#topic-summary");
const draftVersion = document.querySelector("#draft-version");
const knowledgeCard = document.querySelector("#knowledge-card");
const toast = document.querySelector("#toast");
const chatMessages = document.querySelector("#chat-messages");
const chatForm = document.querySelector("#chat-form");
const chatInput = document.querySelector("#chat-input");
const clearChatButton = document.querySelector("#clear-chat");
const studentLibrary = document.querySelector("#student-library");
const documentLibraryGrid = document.querySelector("#document-library-grid");
const studentWorkspace = document.querySelector("#student-workspace");
const backToLibraryButton = document.querySelector("#back-to-library");
const workspaceDocumentTitle = document.querySelector("#workspace-document-title");
const slideDocumentName = document.querySelector("#slide-document-name");
const slideCanvas = document.querySelector("#slide-canvas");
const previousSlideButton = document.querySelector("#previous-slide");
const nextSlideButton = document.querySelector("#next-slide");
const slidePageLabel = document.querySelector("#slide-page-label");
const slideProgressBar = document.querySelector("#slide-progress-bar");

const starterMessage = `
  <div class="message-row assistant-row">
    <div class="tiny-avatar">✦</div>
    <div class="message assistant-message">
      <p>Chào Minh Anh! 👋 Mình chỉ trả lời từ nội dung đã được giảng viên duyệt trong kho kiến thức.</p>
      <p>Bạn muốn tìm hiểu chủ đề nào?</p>
      <div class="source-chip">📚 Nguồn: Supabase · Nội dung đã duyệt</div>
    </div>
  </div>
`;

function studentStarterMessage(document) {
  const documentName = escapeHtml(document?.title || document?.fileName || "bài giảng này");
  const pageCount = Number(document?.pageCount || 0);
  return `
    <div class="message-row assistant-row">
      <div class="tiny-avatar">✦</div>
      <div class="message assistant-message">
        <p>Chào Minh Anh! 👋 Mình đã sẵn sàng hỗ trợ bạn học <strong>${documentName}</strong>.</p>
        <p>Bạn muốn tìm hiểu nội dung nào trong bài giảng?</p>
        <div class="source-chip">📚 Nguồn: ${pageCount ? `${pageCount} slide` : "Tài liệu đã được giảng viên duyệt"}</div>
      </div>
    </div>
  `;
}

async function apiRequest(path, options = {}) {
  const isFormData = options.body instanceof FormData;
  const response = await fetch(path, {
    ...options,
    headers: isFormData
      ? { ...(options.headers || {}) }
      : {
          "Content-Type": "application/json",
          ...(options.headers || {})
        }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `API error ${response.status}`);
  }
  state.backendAvailable = true;
  return payload;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderDocumentLibrary(documents) {
  if (!documents.length) {
    documentLibraryGrid.innerHTML = `
      <div class="library-state">
        <span>📭</span>
        <strong>Chưa có bài giảng nào được phát hành</strong>
        <small>Tài liệu sẽ xuất hiện ở đây sau khi được giảng viên duyệt.</small>
      </div>
    `;
    return;
  }

  documentLibraryGrid.innerHTML = documents.map((document, index) => `
    <button class="lecture-card" type="button" data-document-id="${escapeHtml(document.id)}">
      <span class="lecture-card-cover">
        <span class="pdf-badge">PDF</span>
        <span class="published-badge">✓ ĐÃ DUYỆT</span>
      </span>
      <span class="lecture-card-copy">
        <strong>${escapeHtml(document.title || document.fileName)}</strong>
        <small>${Number(document.pageCount || 0)} slide · Bài giảng ${String(document.lessonOrder || index + 1).padStart(2, "0")}</small>
        <span>Vào học ngay →</span>
      </span>
    </button>
  `).join("");
}

async function loadStudentLibrary(force = false) {
  if (state.studentLibraryLoaded && !force) return;
  documentLibraryGrid.innerHTML = `
    <div class="library-state">
      <span class="library-loader">✦</span>
      <strong>Đang lấy bài giảng đã duyệt...</strong>
      <small>Spark đang mở thư viện của bạn</small>
    </div>
  `;

  try {
    const payload = await apiRequest("/api/student/documents");
    state.studentDocuments = payload.documents || [];
    state.studentLibraryLoaded = true;
    renderDocumentLibrary(state.studentDocuments);
  } catch (error) {
    documentLibraryGrid.innerHTML = `
      <div class="library-state">
        <span>⚠️</span>
        <strong>Chưa thể mở thư viện bài giảng</strong>
        <small>${escapeHtml(error.message)}</small>
        <button class="back-library-button" type="button" data-retry-library>Thử lại</button>
      </div>
    `;
  }
}

function formatSlideInline(value) {
  return escapeHtml(value)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`(.+?)`/g, "<code>$1</code>");
}

function slideMarkdownToHtml(markdown, documentTitle, pageNumber) {
  const lines = String(markdown || "").replace(/\r/g, "").split("\n");
  const output = [];
  let listOpen = false;

  const closeList = () => {
    if (!listOpen) return;
    output.push("</ul>");
    listOpen = false;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }
    if (/^#{1,2}\s+/.test(line)) {
      closeList();
      output.push(`<h2>${formatSlideInline(line.replace(/^#{1,2}\s+/, ""))}</h2>`);
    } else if (/^#{3,6}\s+/.test(line)) {
      closeList();
      output.push(`<h3>${formatSlideInline(line.replace(/^#{3,6}\s+/, ""))}</h3>`);
    } else if (/^[-*•]\s+/.test(line)) {
      if (!listOpen) {
        output.push("<ul>");
        listOpen = true;
      }
      output.push(`<li>${formatSlideInline(line.replace(/^[-*•]\s+/, ""))}</li>`);
    } else if (/^!\[.*\]\(.+\)$/.test(line)) {
      closeList();
      output.push("<p><em>🖼️ Hình minh hoạ trong slide gốc</em></p>");
    } else {
      closeList();
      output.push(`<p>${formatSlideInline(line)}</p>`);
    }
  }
  closeList();

  if (!output.length) {
    return `
      <div class="slide-empty">
        <strong>Slide ${pageNumber}</strong>
        <span>Trang này không có văn bản được parser nhận diện.</span>
      </div>
    `;
  }

  const hasHeading = lines.some((line) => /^#{1,6}\s+/.test(line.trim()));
  return `
    <div class="slide-content">
      ${hasHeading ? "" : `<h2>${escapeHtml(documentTitle)} · Slide ${pageNumber}</h2>`}
      ${output.join("")}
    </div>
  `;
}

function updateSlideNavigation() {
  const pageCount = Math.max(1, Number(state.selectedStudentDocument?.pageCount || 1));
  slidePageLabel.textContent = `Slide ${state.currentSlide} / ${pageCount}`;
  slideProgressBar.style.width = `${(state.currentSlide / pageCount) * 100}%`;
  previousSlideButton.disabled = state.currentSlide <= 1;
  nextSlideButton.disabled = state.currentSlide >= pageCount;
}

function renderPdfPage(pageNumber) {
  if (!state.currentPdfUrl || !state.selectedStudentDocument) return;
  const pageCount = Math.max(
    1,
    Number(state.selectedStudentDocument.pageCount || 1)
  );
  state.currentSlide = Math.min(
    pageCount,
    Math.max(1, Number(pageNumber || 1))
  );
  const viewerUrl =
    `${state.currentPdfUrl}#page=${state.currentSlide}&view=FitH&toolbar=0`;
  slideCanvas.innerHTML = `
    <iframe
      class="pdf-frame"
      src="${escapeHtml(viewerUrl)}"
      title="${escapeHtml(state.selectedStudentDocument.title || "Slide bài giảng")} · Slide ${state.currentSlide}">
    </iframe>
  `;
  updateSlideNavigation();
}

async function loadSlide(pageNumber) {
  const document = state.selectedStudentDocument;
  if (!document) return;

  const pageCount = Math.max(1, Number(document.pageCount || 1));
  const targetPage = Math.min(pageCount, Math.max(1, Number(pageNumber || 1)));
  state.currentSlide = targetPage;
  updateSlideNavigation();
  const cacheKey = `${document.id}:${targetPage}`;
  const cachedSlide = state.slideCache.get(cacheKey);
  if (cachedSlide) {
    slideCanvas.innerHTML = slideMarkdownToHtml(
      cachedSlide.markdown,
      document.title || document.fileName,
      targetPage
    );
    return;
  }

  slideCanvas.innerHTML = `
    <div class="slide-loading">
      <span>✦</span>
      <strong>Đang mở slide ${targetPage}...</strong>
    </div>
  `;
  previousSlideButton.disabled = true;
  nextSlideButton.disabled = true;

  try {
    const payload = await apiRequest(
      `/api/student/documents/${encodeURIComponent(document.id)}/slides/${targetPage}`
    );
    state.slideCache.set(cacheKey, payload.slide);
    slideCanvas.innerHTML = slideMarkdownToHtml(
      payload.slide.markdown,
      document.title || document.fileName,
      targetPage
    );
  } catch (error) {
    slideCanvas.innerHTML = `
      <div class="slide-empty">
        <strong>Không thể tải slide ${targetPage}</strong>
        <span>${escapeHtml(error.message)}</span>
      </div>
    `;
  } finally {
    updateSlideNavigation();
  }
}

async function loadStudentDocumentViewer(document) {
  state.currentPdfUrl = null;
  if (!document.originalFileAvailable) {
    await loadSlide(1);
    return;
  }

  slideCanvas.innerHTML = `
    <div class="slide-loading">
      <span>✦</span>
      <strong>Đang mở PDF gốc...</strong>
    </div>
  `;
  previousSlideButton.disabled = true;
  nextSlideButton.disabled = true;

  try {
    const payload = await apiRequest(
      `/api/student/documents/${encodeURIComponent(document.id)}/pdf-url`
    );
    state.currentPdfUrl = payload.pdfUrl;
    renderPdfPage(1);
  } catch (error) {
    console.warn("Không thể mở PDF gốc, dùng nội dung đã parse:", error.message);
    await loadSlide(1);
  }
}

function showStudentSlide(pageNumber) {
  if (state.currentPdfUrl) {
    renderPdfPage(pageNumber);
  } else {
    loadSlide(pageNumber);
  }
}

function openStudentDocument(document) {
  state.selectedStudentDocument = document;
  state.currentSlide = 1;
  workspaceDocumentTitle.textContent = document.title || document.fileName;
  slideDocumentName.textContent = document.fileName;
  studentLibrary.classList.add("hidden");
  studentWorkspace.classList.remove("hidden");
  chatMessages.innerHTML = studentStarterMessage(document);
  loadStudentDocumentViewer(document);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showStudentLibrary() {
  studentWorkspace.classList.add("hidden");
  studentLibrary.classList.remove("hidden");
  state.selectedStudentDocument = null;
  state.currentPdfUrl = null;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function currentDraftPayload() {
  return {
    title: topicTitle.value.trim(),
    summary: topicSummary.value.trim(),
    citations: state.aiDraft?.citations || [],
    sourcePageStart: state.aiDraft?.citations?.[0] || null,
    sourcePageEnd: state.aiDraft?.citations?.at(-1) || null,
    confidence: state.aiDraft?.confidence ?? null
  };
}

async function createStoredDraft() {
  if (!state.documentId) {
    const form = new FormData();
    form.append("slideFile", state.selectedFile);
    form.append("uploadedBy", "Minh Anh");
    const payload = await apiRequest("/api/process", {
      method: "POST",
      body: form
    });
    state.documentId = payload.documentId;
    state.draftId = payload.draftId;
    state.aiDraft = payload.draft;
    state.pageCount = payload.pageCount;
    state.parser = payload.parser || null;
    state.parseStats = payload.parseStats || null;
    renderAiDraft(payload);
    return payload.draft;
  }

  const draftPayload = await apiRequest(`/api/documents/${state.documentId}/drafts`, {
    method: "POST",
    body: JSON.stringify(currentDraftPayload())
  });
  state.draftId = draftPayload.draft.id;
  return draftPayload.draft;
}

function renderAiDraft(payload) {
  const draft = payload.draft;
  const citations = draft.citations || [];
  const sourceSlide = draft.sourceSlide || citations[0] || 1;
  topicTitle.value = draft.title;
  topicSummary.value = draft.summary;
  document.querySelector(".document-toolbar strong").textContent = payload.fileName;
  document.querySelector(".document-toolbar small").textContent =
    `Trang nguồn đang đối chiếu: ${citations.join(", ") || "chưa có"}`;
  document.querySelector(".document-toolbar > span").textContent =
    `Trang ${sourceSlide} / ${payload.pageCount}`;
  document.querySelector(".mock-slide .slide-kicker").textContent =
    `SLIDE ${sourceSlide}`;
  document.querySelector(".mock-slide h3").textContent = draft.title;
  document.querySelector(".mock-slide p").textContent =
    draft.sourceExcerpt || draft.summary;
  document.querySelector(".mock-slide small").textContent =
    `Nguồn: Slide ${sourceSlide} · ${payload.fileName}`;
  document.querySelector(".source-confidence strong").textContent =
    `${Math.round(Number(draft.confidence || 0) * 100)}%`;
  document.querySelector(".citation-editor strong").textContent =
    citations.length
      ? citations.map((number) => `Slide ${number}`).join(" · ")
      : "Chưa có trích dẫn hợp lệ";
}

function switchView(viewName) {
  roleButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.view === viewName);
  });
  views.forEach((view) => {
    view.classList.toggle("active", view.id === `${viewName}-view`);
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

roleButtons.forEach((button) => {
  button.addEventListener("click", () => switchView(button.dataset.view));
});

document.querySelectorAll("[data-view-jump]").forEach((button) => {
  button.addEventListener("click", () => switchView(button.dataset.viewJump));
});

function setSelectedFile(file) {
  state.selectedFile = file || {
    name: "Day 02 — Product Thinking.pdf",
    size: 8.2 * 1024 * 1024
  };
  fileName.textContent = state.selectedFile.name;
  const size = state.selectedFile.size
    ? `${(state.selectedFile.size / 1024 / 1024).toFixed(1)} MB`
    : "8.2 MB";
  fileMeta.textContent = `64 trang · ${size}`;
  selectedFile.classList.remove("hidden");
  state.documentId = null;
  state.draftId = null;
  state.aiDraft = null;
  state.pageCount = 0;
}

fileInput.addEventListener("change", (event) => {
  if (event.target.files[0]) setSelectedFile(event.target.files[0]);
});

["dragenter", "dragover"].forEach((eventName) => {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.add("dragging");
  });
});

["dragleave", "drop"].forEach((eventName) => {
  dropzone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragging");
  });
});

dropzone.addEventListener("drop", (event) => {
  if (event.dataTransfer.files[0]) setSelectedFile(event.dataTransfer.files[0]);
});

const wait = (duration) => new Promise((resolve) => setTimeout(resolve, duration));

async function runPipeline() {
  if (state.processing) return;
  if (!state.selectedFile) setSelectedFile(null);

  state.processing = true;
  processButton.disabled = true;
  processButton.innerHTML = "<span>✦</span> Đang xử lý tài liệu...";
  knowledgeCard.classList.add("hidden");
  reviewCard.classList.add("hidden");
  state.knowledgeReady = false;
  approveButton.disabled = false;
  regenerateButton.disabled = false;
  approveButton.innerHTML = "<span>✓</span> Duyệt & lưu vào database";
  regenerateButton.innerHTML = "<span>↻</span> Tạo lại bằng LLM";
  reviewStatus.innerHTML = `
    <span>💡</span>
    <p><strong>Giảng viên là người quyết định cuối cùng</strong><small>Nội dung chỉ xuất hiện với học viên sau khi được duyệt.</small></p>
  `;
  pipelineSteps.forEach((step) => step.classList.remove("active", "done"));
  pipelineLines.forEach((line) => line.classList.remove("done"));

  const notes = [
    "PyMuPDF4LLM đang parse từng trang, giữ Markdown và metadata trích dẫn...",
    "LLM đang đọc nội dung đã parse để tạo bản nháp có citation..."
  ];

  for (let index = 0; index < 2; index += 1) {
    pipelineSteps[index].classList.add("active");
    processingNote.textContent = notes[index];
    await wait(950);
    pipelineSteps[index].classList.remove("active");
    pipelineSteps[index].classList.add("done");
    if (pipelineLines[index]) pipelineLines[index].classList.add("done");
  }

  let persistenceMessage = "Bản nháp đã tạo xong.";
  try {
    const draft = await createStoredDraft();
    draftVersion.textContent = `Bản nháp #${draft.version}`;
    const parserLabel = state.parser?.name === "pymupdf4llm"
      ? `PyMuPDF4LLM đã parse ${state.pageCount} trang`
      : `Đã parse ${state.pageCount} trang`;
    const chunkLabel = state.parseStats?.chunkCount
      ? ` thành ${state.parseStats.chunkCount} chunks`
      : "";
    persistenceMessage =
      `${parserLabel}${chunkLabel}; bản nháp đã lưu ở Supabase với trạng thái chờ duyệt.`;
  } catch (error) {
    state.backendAvailable = false;
    console.error("Không thể xử lý slide:", error);
    state.processing = false;
    processButton.disabled = false;
    processButton.innerHTML = "<span>↻</span> Thử đọc lại slide";
    processingNote.textContent = `Không thể tạo bản nháp: ${error.message}`;
    pipelineSteps.forEach((step) => step.classList.remove("active"));
    return;
  }

  state.processing = false;
  processButton.disabled = false;
  processButton.innerHTML = "<span>✓</span> Đã tạo bản nháp";
  pipelineSteps[2].classList.add("active");
  processingNote.textContent = `${persistenceMessage} Đang chờ giảng viên kiểm tra.`;
  reviewCard.classList.remove("hidden");
  reviewCard.scrollIntoView({ behavior: "smooth", block: "start" });
}

processButton.addEventListener("click", runPipeline);

regenerateButton.addEventListener("click", async () => {
  if (state.processing) return;
  if (!state.documentId) {
    processingNote.textContent = "Hãy upload và xử lý tài liệu trước khi tạo lại.";
    return;
  }
  state.processing = true;
  regenerateButton.disabled = true;
  approveButton.disabled = true;
  regenerateButton.innerHTML = "<span>✦</span> LLM đang tạo lại...";
  reviewStatus.innerHTML = `
    <span>🪄</span>
    <p><strong>Đang tạo một phương án khác</strong><small>Bản hiện tại chưa được lưu vào database.</small></p>
  `;
  try {
    const payload = await apiRequest(
      `/api/documents/${state.documentId}/regenerate`,
      { method: "POST", body: JSON.stringify({}) }
    );
    state.draftId = payload.draftId;
    state.aiDraft = payload.draft;
    state.pageCount = payload.pageCount || state.pageCount;
    renderAiDraft(payload);
    draftVersion.textContent = `Bản nháp #${payload.draft.version}`;
    reviewStatus.innerHTML = `
      <span>👀</span>
      <p><strong>Đã tạo bản nháp mới — vui lòng kiểm tra lại</strong><small>Mọi chỉnh sửa trực tiếp của giảng viên sẽ được giữ khi phê duyệt.</small></p>
    `;
  } catch (error) {
    console.error("Không thể tạo lại nội dung bằng LLM:", error);
    reviewStatus.innerHTML = `
      <span>⚠️</span>
      <p><strong>Không thể tạo lại nội dung</strong><small>${escapeHtml(error.message)}</small></p>
    `;
  } finally {
    regenerateButton.innerHTML = "<span>↻</span> Tạo lại bằng LLM";
    regenerateButton.disabled = false;
    approveButton.disabled = false;
    state.processing = false;
  }
});

approveButton.addEventListener("click", async () => {
  if (state.processing) return;
  const checks = [...document.querySelectorAll(".review-checks input")];
  if (checks.some((check) => !check.checked)) {
    reviewStatus.innerHTML = `
      <span>⚠️</span>
      <p><strong>Chưa thể phê duyệt</strong><small>Hãy xác nhận đủ ba tiêu chí kiểm duyệt trước khi lưu.</small></p>
    `;
    return;
  }

  state.processing = true;
  approveButton.disabled = true;
  regenerateButton.disabled = true;
  approveButton.innerHTML = "<span>✦</span> Đang lưu database...";
  pipelineSteps[2].classList.remove("active");
  pipelineSteps[2].classList.add("done");
  pipelineLines[2].classList.add("done");
  pipelineSteps[3].classList.add("active");
  processingNote.textContent = "Giảng viên đã duyệt. Đang tạo chỉ mục và lưu nội dung vào database...";
  try {
    if (state.documentId && state.draftId) {
      await apiRequest(`/api/drafts/${state.draftId}`, {
        method: "PUT",
        body: JSON.stringify({
          ...currentDraftPayload(),
          teacherNote: "Đã đối chiếu trên giao diện kiểm duyệt."
        })
      });
      await apiRequest(`/api/drafts/${state.draftId}/approve`, {
        method: "POST",
        body: JSON.stringify({
          reviewedBy: "Minh Anh",
          confirmations: {
            sourceAccurate: true,
            noOutsideKnowledge: true,
            levelAppropriate: true
          }
        })
      });
    } else {
      await wait(950);
    }
  } catch (error) {
    console.error("Không thể phê duyệt trên Supabase:", error);
    pipelineSteps[2].classList.remove("done");
    pipelineSteps[2].classList.add("active");
    pipelineSteps[3].classList.remove("active");
    pipelineLines[2].classList.remove("done");
    processingNote.textContent = `Không thể lưu database: ${error.message}`;
    reviewStatus.innerHTML = `
      <span>⚠️</span>
      <p><strong>Lưu Supabase thất bại</strong><small>${escapeHtml(error.message)}</small></p>
    `;
    state.processing = false;
    approveButton.disabled = false;
    regenerateButton.disabled = false;
    approveButton.innerHTML = "<span>✓</span> Thử duyệt & lưu lại";
    return;
  }
  pipelineSteps[3].classList.remove("active");
  pipelineSteps[3].classList.add("done");

  state.processing = false;
  state.knowledgeReady = true;
  processButton.innerHTML = "<span>✓</span> Đã tạo kho kiến thức";
  processingNote.textContent = "Hoàn tất! Nội dung đã duyệt sẵn sàng để chatbot truy xuất.";
  approveButton.innerHTML = "<span>✓</span> Đã duyệt & lưu database";
  reviewStatus.innerHTML = `
    <span>✅</span>
    <p><strong>Nội dung đã được phát hành</strong><small>Học viên sẽ nhận đúng phiên bản giảng viên vừa phê duyệt.</small></p>
  `;
  knowledgeCard.classList.remove("hidden");
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 3800);
  knowledgeCard.scrollIntoView({ behavior: "smooth", block: "center" });
});

function addUserMessage(text) {
  const row = document.createElement("div");
  row.className = "message-row user-row";
  const bubble = document.createElement("div");
  bubble.className = "message user-message";
  bubble.textContent = text;
  row.appendChild(bubble);
  chatMessages.appendChild(row);
}

function addThinking() {
  const row = document.createElement("div");
  row.className = "message-row assistant-row";
  row.dataset.thinking = "true";
  row.innerHTML = `
    <div class="tiny-avatar">✦</div>
    <div class="message assistant-message thinking">
      <span></span><span></span><span></span>
    </div>
  `;
  chatMessages.appendChild(row);
  return row;
}

function addTrace(chatResponse) {
  const sourceCount = chatResponse.sources?.length || 0;
  const usesQuiz = chatResponse.mode === "structured-quiz";
  const usesLlm = chatResponse.mode === "database+llm" || usesQuiz;
  const usesApprovedDraft = chatResponse.mode === "content-draft-summary";
  const contextLabel = chatResponse.context?.documentName
    ? `${chatResponse.context.documentName} · slide ${chatResponse.context.currentSlide}`
    : null;
  const providerLabel = chatResponse.llm?.provider === "openrouter"
    ? "OpenRouter · Nemotron"
    : chatResponse.llm?.provider === "gemini"
      ? "Gemini backup"
      : "LLM";
  const retrievalLabel = chatResponse.cache?.answerHit
    ? "Cache tức thì"
    : usesApprovedDraft
      ? "Content draft đã duyệt"
    : `Supabase ${Math.round(Number(chatResponse.timing?.retrievalMs || 0))}ms`;
  const trace = document.createElement("div");
  trace.className = "retrieval-trace";
  trace.innerHTML = `
    <strong>${
      usesApprovedDraft
        ? "📘 Tóm tắt bài giảng đã được duyệt"
        : usesQuiz
          ? "🧩 Quiz tạo từ nội dung đã duyệt"
        : usesLlm
          ? "🧠 Tổng hợp từ dữ liệu đã duyệt"
          : "🔎 Truy xuất kho kiến thức"
    }</strong>
    <div class="trace-steps">
      ${contextLabel ? `<span>Đã xác định ${escapeHtml(contextLabel)}</span><b>→</b>` : ""}
      <span>${retrievalLabel}</span><b>→</b><span>${sourceCount} nguồn phù hợp</span>
      ${usesLlm ? `<b>→</b><span>${providerLabel} tổng hợp có ràng buộc nguồn</span>` : ""}
      <b>→</b><span>Câu trả lời có nguồn</span>
    </div>
  `;
  chatMessages.appendChild(trace);
}

function addAssistantMessage(chatResponse) {
  const sourceHtml = (chatResponse.sources || []).length
    ? chatResponse.sources.map((source) => {
        const pages = source.pages?.length
          ? ` · Slide ${source.pages.join(", ")}`
          : "";
        return `<div class="source-chip">📎 ${escapeHtml(source.fileName)} · ${escapeHtml(source.title)}${escapeHtml(pages)}</div>`;
      }).join("")
    : `<div class="source-chip">📎 Không có nguồn phù hợp trong kho kiến thức đã duyệt</div>`;
  const warningHtml = chatResponse.warning
    ? `<p><small>⚠️ ${escapeHtml(chatResponse.warning)}</small></p>`
    : "";
  const difficultyLabels = {
    easy: "Dễ",
    medium: "Trung bình",
    hard: "Khó"
  };
  const quizHtml = chatResponse.quiz?.questions?.length
    ? `
      <div class="quiz-shell" data-quiz>
        <div class="quiz-heading">
          <div>
            <span>QUIZ TƯƠNG TÁC</span>
            <strong>${escapeHtml(chatResponse.quiz.title || "Quiz bài giảng")}</strong>
          </div>
          <b>${escapeHtml(difficultyLabels[chatResponse.quiz.difficulty] || "Trung bình")}</b>
        </div>
        ${chatResponse.quiz.questions.map((item, questionIndex) => `
          <section
            class="quiz-question-card"
            data-quiz-question
            data-correct-index="${Number(item.correctOptionIndex)}">
            <div class="quiz-question-title">
              <span>${questionIndex + 1}</span>
              <strong>${escapeHtml(item.question)}</strong>
            </div>
            <div class="quiz-options">
              ${item.options.map((option, optionIndex) => `
                <button
                  type="button"
                  data-quiz-option
                  data-option-index="${optionIndex}">
                  <i>${String.fromCharCode(65 + optionIndex)}</i>
                  <span>${escapeHtml(option)}</span>
                </button>
              `).join("")}
            </div>
            <div class="quiz-feedback hidden" data-quiz-feedback>
              <strong data-feedback-title></strong>
              <p>${escapeHtml(item.explanation || "Hãy đối chiếu lại nội dung bài giảng.")}</p>
              ${item.sourceSlides?.length
                ? `<small>📎 Slide ${item.sourceSlides.map(Number).join(", ")}</small>`
                : ""}
            </div>
          </section>
        `).join("")}
        <div class="quiz-score" data-quiz-score>Đã trả lời 0/${chatResponse.quiz.questions.length}</div>
      </div>
    `
    : "";
  const row = document.createElement("div");
  row.className = "message-row assistant-row";
  if (chatResponse.quiz?.questions?.length) {
    row.classList.add("quiz-message-row");
  }
  row.innerHTML = `
    <div class="tiny-avatar">✦</div>
    <div class="message assistant-message">
      <p>${escapeHtml(chatResponse.answer).replaceAll("\n", "<br>")}</p>
      ${warningHtml}
      ${quizHtml}
      ${sourceHtml}
    </div>
  `;
  chatMessages.appendChild(row);
}

chatMessages.addEventListener("click", (event) => {
  const optionButton = event.target.closest("[data-quiz-option]");
  if (!optionButton || optionButton.disabled) return;

  const questionCard = optionButton.closest("[data-quiz-question]");
  const quizShell = optionButton.closest("[data-quiz]");
  const selectedIndex = Number(optionButton.dataset.optionIndex);
  const correctIndex = Number(questionCard.dataset.correctIndex);
  const isCorrect = selectedIndex === correctIndex;
  const optionButtons = [...questionCard.querySelectorAll("[data-quiz-option]")];

  optionButtons.forEach((button) => {
    button.disabled = true;
    const optionIndex = Number(button.dataset.optionIndex);
    if (optionIndex === correctIndex) button.classList.add("correct");
    if (optionIndex === selectedIndex && !isCorrect) button.classList.add("incorrect");
  });
  questionCard.dataset.answered = "true";
  questionCard.dataset.correct = String(isCorrect);

  const feedback = questionCard.querySelector("[data-quiz-feedback]");
  const feedbackTitle = questionCard.querySelector("[data-feedback-title]");
  feedback.classList.remove("hidden");
  feedback.classList.toggle("correct-feedback", isCorrect);
  feedbackTitle.textContent = isCorrect
    ? "Chính xác! 🎉"
    : `Chưa đúng — đáp án là ${String.fromCharCode(65 + correctIndex)}.`;

  const questionCards = [...quizShell.querySelectorAll("[data-quiz-question]")];
  const answered = questionCards.filter(
    (card) => card.dataset.answered === "true"
  );
  const correct = answered.filter((card) => card.dataset.correct === "true");
  const score = quizShell.querySelector("[data-quiz-score]");
  score.textContent = answered.length === questionCards.length
    ? `Hoàn thành · ${correct.length}/${questionCards.length} câu đúng`
    : `Đã trả lời ${answered.length}/${questionCards.length} · Đúng ${correct.length}`;
});

async function requestChatAnswer(question) {
  const document = state.selectedStudentDocument;
  if (!document) {
    throw new Error("Hãy chọn một bài giảng trước khi đặt câu hỏi.");
  }
  return apiRequest("/api/chat", {
    method: "POST",
    body: JSON.stringify({
      question,
      documentId: document.id,
      documentName: document.fileName,
      currentSlide: state.currentSlide
    })
  });
}

async function askQuestion(question) {
  const cleanQuestion = question.trim();
  if (!cleanQuestion) return;

  addUserMessage(cleanQuestion);
  chatInput.value = "";
  chatInput.style.height = "auto";
  chatMessages.scrollTop = chatMessages.scrollHeight;

  const thinking = addThinking();
  try {
    const chatResponse = await requestChatAnswer(cleanQuestion);
    thinking.remove();
    addTrace(chatResponse);
    addAssistantMessage(chatResponse);
  } catch (error) {
    thinking.remove();
    console.error("Không thể lấy phản hồi chatbot:", error);
    addAssistantMessage({
      answer:
        `Không thể kết nối tới kho kiến thức: ${error.message}. ` +
        "Vui lòng kiểm tra Node server và kết nối Supabase.",
      grounded: false,
      mode: "error",
      sources: []
    });
  } finally {
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  askQuestion(chatInput.value);
});

document.querySelectorAll("[data-question]").forEach((button) => {
  button.addEventListener("click", () => {
    switchView("student");
    setTimeout(() => askQuestion(button.dataset.question), 180);
  });
});

chatInput.addEventListener("input", () => {
  chatInput.style.height = "auto";
  chatInput.style.height = `${Math.min(chatInput.scrollHeight, 120)}px`;
});

chatInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    chatForm.requestSubmit();
  }
});

clearChatButton.addEventListener("click", () => {
  chatMessages.innerHTML = state.selectedStudentDocument
    ? studentStarterMessage(state.selectedStudentDocument)
    : starterMessage;
});

documentLibraryGrid.addEventListener("click", (event) => {
  const retryButton = event.target.closest("[data-retry-library]");
  if (retryButton) {
    loadStudentLibrary(true);
    return;
  }

  const documentCard = event.target.closest("[data-document-id]");
  if (!documentCard) return;
  const document = state.studentDocuments.find(
    (item) => item.id === documentCard.dataset.documentId
  );
  if (document) openStudentDocument(document);
});

backToLibraryButton.addEventListener("click", showStudentLibrary);
previousSlideButton.addEventListener("click", () => {
  if (state.currentSlide > 1) showStudentSlide(state.currentSlide - 1);
});
nextSlideButton.addEventListener("click", () => {
  const pageCount = Number(state.selectedStudentDocument?.pageCount || 1);
  if (state.currentSlide < pageCount) showStudentSlide(state.currentSlide + 1);
});

const previewParams = new URLSearchParams(window.location.search);
const requestedView = previewParams.get("view");
if (requestedView === "teacher" || requestedView === "student") {
  switchView(requestedView);
}

if (previewParams.get("stage") === "review") {
  switchView("teacher");
  setSelectedFile(null);
  setTimeout(runPipeline, 150);
}

loadStudentLibrary();
