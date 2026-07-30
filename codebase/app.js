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
  backendAvailable: null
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
  const usesLlm = chatResponse.mode === "database+llm";
  const providerLabel = chatResponse.llm?.provider === "openrouter"
    ? "OpenRouter · Nemotron"
    : chatResponse.llm?.provider === "gemini"
      ? "Gemini backup"
      : "LLM";
  const retrievalLabel = chatResponse.cache?.answerHit
    ? "Cache tức thì"
    : `Supabase ${Math.round(Number(chatResponse.timing?.retrievalMs || 0))}ms`;
  const trace = document.createElement("div");
  trace.className = "retrieval-trace";
  trace.innerHTML = `
    <strong>${usesLlm ? "🧠 Tổng hợp từ dữ liệu đã duyệt" : "🔎 Truy xuất kho kiến thức"}</strong>
    <div class="trace-steps">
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
  const row = document.createElement("div");
  row.className = "message-row assistant-row";
  row.innerHTML = `
    <div class="tiny-avatar">✦</div>
    <div class="message assistant-message">
      <p>${escapeHtml(chatResponse.answer).replaceAll("\n", "<br>")}</p>
      ${warningHtml}
      ${sourceHtml}
    </div>
  `;
  chatMessages.appendChild(row);
}

async function requestChatAnswer(question) {
  return apiRequest("/api/chat", {
    method: "POST",
    body: JSON.stringify({ question })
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
  chatMessages.innerHTML = starterMessage;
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
