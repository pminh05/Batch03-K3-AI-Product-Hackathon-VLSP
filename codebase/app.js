const state = {
  file: null,
  documentId: null,
  draft: null,
  busy: false,
  approved: false,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const fileInput = $("#file-input");
const dropzone = $("#dropzone");
const processButton = $("#process-button");
const reviewCard = $("#review-card");
const topicTitle = $("#topic-title");
const topicSummary = $("#topic-summary");
const regenerateButton = $("#regenerate-button");
const approveButton = $("#approve-button");
const reviewStatus = $("#review-status");
const processingNote = $("#processing-note p");
const chatMessages = $("#chat-messages");
const chatForm = $("#chat-form");
const chatInput = $("#chat-input");

function switchView(name) {
  $$(".role-button").forEach((button) =>
    button.classList.toggle("active", button.dataset.view === name)
  );
  $$(".view").forEach((view) =>
    view.classList.toggle("active", view.id === `${name}-view`)
  );
}

$$(".role-button").forEach((button) =>
  button.addEventListener("click", () => switchView(button.dataset.view))
);
$$("[data-view-jump]").forEach((button) =>
  button.addEventListener("click", () => switchView(button.dataset.viewJump))
);

function setStatus(title, detail, icon = "💡") {
  reviewStatus.innerHTML = "";
  const symbol = document.createElement("span");
  symbol.textContent = icon;
  const copy = document.createElement("p");
  const strong = document.createElement("strong");
  const small = document.createElement("small");
  strong.textContent = title;
  small.textContent = detail;
  copy.append(strong, small);
  reviewStatus.append(symbol, copy);
}

function errorMessage(error) {
  return error?.message || "Có lỗi xảy ra. Vui lòng thử lại.";
}

async function api(path, options = {}) {
  const response = await fetch(path, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.detail || "Máy chủ không phản hồi.");
  return payload;
}

function selectFile(file) {
  if (!file) return;
  const suffix = file.name.split(".").pop().toLowerCase();
  if (!["pdf", "pptx"].includes(suffix)) {
    processingNote.textContent = "Chỉ hỗ trợ tệp PDF hoặc PPTX.";
    return;
  }
  if (file.size > 50 * 1024 * 1024) {
    processingNote.textContent = "Tệp vượt quá giới hạn 50 MB.";
    return;
  }
  state.file = file;
  $("#file-name").textContent = file.name;
  $("#file-meta").textContent = `${(file.size / 1024 / 1024).toFixed(1)} MB`;
  $("#selected-file").classList.remove("hidden");
  processingNote.textContent = "Tệp hợp lệ. Sẵn sàng đọc nội dung từng slide.";
}

fileInput.addEventListener("change", (event) => selectFile(event.target.files[0]));
["dragenter", "dragover"].forEach((name) =>
  dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.add("dragging");
  })
);
["dragleave", "drop"].forEach((name) =>
  dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.remove("dragging");
  })
);
dropzone.addEventListener("drop", (event) =>
  selectFile(event.dataTransfer.files[0])
);

function updatePipeline(doneCount, activeIndex = -1) {
  const steps = $$(".pipeline-step");
  const lines = $$(".pipeline-line");
  steps.forEach((step, index) => {
    step.classList.toggle("done", index < doneCount);
    step.classList.toggle("active", index === activeIndex);
  });
  lines.forEach((line, index) =>
    line.classList.toggle("done", index < doneCount - 1)
  );
}

function showDraft(payload) {
  state.documentId = payload.document_id || state.documentId;
  if (state.documentId) {
    localStorage.setItem("vlearn_document_id", state.documentId);
  }
  state.draft = payload.draft;
  topicTitle.value = state.draft.title || "Tổng quan tài liệu";
  topicSummary.value = state.draft.summary || "";
  $("#draft-version").textContent = state.draft.ai_generated
    ? "Bản nháp do AI tạo"
    : "Bản trích xuất dự phòng";

  const citation = $(".citation-editor strong");
  const citations = state.draft.citations || [];
  citation.textContent = citations.length
    ? citations.map((number) => `Slide ${number}`).join(" · ")
    : "Chưa có trích dẫn";

  const confidence = Math.round((Number(state.draft.confidence) || 0) * 100);
  $(".source-confidence strong").textContent = `${confidence}%`;
  if (payload.filename) {
    $(".document-toolbar strong").textContent = payload.filename;
    $(".document-toolbar > span").textContent =
      `Đã đọc ${payload.page_count} slide`;
  }
  if (payload.preview?.[0]?.content) {
    $(".mock-slide p").textContent =
      payload.preview[0].content.slice(0, 600) || "Slide không có văn bản.";
    $(".mock-slide small").textContent = "Nguồn: Slide 1";
  }
  reviewCard.classList.remove("hidden");
  setStatus(
    "AI đã đọc xong và tạo bản hiểu đầu tiên",
    "Hãy đối chiếu nội dung và trích dẫn trước khi phê duyệt.",
    "👀"
  );
}

async function processSlides() {
  if (state.busy) return;
  if (!state.file) {
    processingNote.textContent = "Hãy chọn một tệp PDF hoặc PPTX trước.";
    fileInput.click();
    return;
  }

  state.busy = true;
  processButton.disabled = true;
  processButton.textContent = "✦ Đang đọc slide thật...";
  reviewCard.classList.add("hidden");
  updatePipeline(0, 0);
  processingNote.textContent =
    "Đang trích xuất chữ, bảng và ghi chú theo đúng số slide...";

  const body = new FormData();
  body.append("file", state.file);
  try {
    await wait(250);
    updatePipeline(1, 1);
    processingNote.textContent =
      "Gemini đang phân tích toàn bộ ngữ cảnh và gắn trích dẫn...";
    const payload = await api("/api/documents", { method: "POST", body });
    showDraft(payload);
    state.approved = Boolean(payload.approved);
    if (state.approved) {
      updatePipeline(4);
      $("#knowledge-card").classList.remove("hidden");
    } else {
      updatePipeline(2, 2);
    }
    processButton.textContent = payload.deduplicated
      ? "✓ Tài liệu đã có trong database"
      : "✓ Đã đọc và hiểu slide";
    processingNote.textContent = payload.deduplicated
      ? `Không lưu lại: tài liệu này đã tồn tại (${payload.page_count} slide).`
      : `Hoàn tất: đã đọc ${payload.page_count} slide. Nội dung đang chờ giảng viên duyệt.`;
    reviewCard.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    updatePipeline(0);
    processButton.textContent = "✦ Đọc và tạo kho kiến thức";
    processingNote.textContent = errorMessage(error);
  } finally {
    state.busy = false;
    processButton.disabled = false;
  }
}

processButton.addEventListener("click", processSlides);

regenerateButton.addEventListener("click", async () => {
  if (!state.documentId || state.busy) return;
  state.busy = true;
  regenerateButton.disabled = true;
  setStatus("AI đang đọc lại tài liệu", "Đang tạo một cách diễn giải khác...", "🪄");
  try {
    const payload = await api(
      `/api/documents/${state.documentId}/regenerate`,
      { method: "POST" }
    );
    showDraft(payload);
  } catch (error) {
    setStatus("Không thể tạo lại", errorMessage(error), "⚠️");
  } finally {
    state.busy = false;
    regenerateButton.disabled = false;
  }
});

approveButton.addEventListener("click", async () => {
  if (!state.documentId || state.busy) return;
  if ($$(".review-checks input").some((check) => !check.checked)) {
    setStatus(
      "Chưa thể phê duyệt",
      "Hãy xác nhận đủ ba tiêu chí kiểm duyệt.",
      "⚠️"
    );
    return;
  }
  state.busy = true;
  approveButton.disabled = true;
  try {
    await api(`/api/documents/${state.documentId}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: topicTitle.value,
        summary: topicSummary.value,
        citations: state.draft.citations || [],
      }),
    });
    state.approved = true;
    localStorage.setItem("vlearn_document_approved", "true");
    updatePipeline(4);
    $("#knowledge-card").classList.remove("hidden");
    setStatus(
      "Nội dung đã được phê duyệt",
      "Chatbot giờ chỉ trả lời dựa trên tài liệu này.",
      "✅"
    );
  } catch (error) {
    setStatus("Không thể phê duyệt", errorMessage(error), "⚠️");
  } finally {
    state.busy = false;
    approveButton.disabled = false;
  }
});

function addMessage(text, type, citations = []) {
  const row = document.createElement("div");
  row.className = `message-row ${type}-row`;
  const bubble = document.createElement("div");
  bubble.className = `message ${type}-message`;
  const paragraph = document.createElement("p");
  paragraph.textContent = text;
  bubble.appendChild(paragraph);
  if (citations.length) {
    const source = document.createElement("div");
    source.className = "source-chip";
    source.textContent =
      "📎 Nguồn: " + citations.map((n) => `Slide ${n}`).join(", ");
    bubble.appendChild(source);
  }
  row.appendChild(bubble);
  chatMessages.appendChild(row);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

async function ask(question) {
  const clean = question.trim();
  if (!clean) return;
  addMessage(clean, "user");
  chatInput.value = "";
  if (!state.approved) {
    addMessage("Giảng viên cần tải và phê duyệt tài liệu trước.", "assistant");
    return;
  }
  try {
    const result = await api("/api/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ document_id: state.documentId, question: clean }),
    });
    addMessage(result.answer, "assistant", result.citations || []);
  } catch (error) {
    addMessage(errorMessage(error), "assistant");
  }
}

chatForm.addEventListener("submit", (event) => {
  event.preventDefault();
  ask(chatInput.value);
});
$$("[data-question]").forEach((button) =>
  button.addEventListener("click", () => {
    switchView("student");
    ask(button.dataset.question);
  })
);
$("#clear-chat").addEventListener("click", () => {
  chatMessages.innerHTML = "";
  addMessage("Bạn muốn ôn phần nào trong tài liệu?", "assistant");
});

const params = new URLSearchParams(location.search);
if (["teacher", "student"].includes(params.get("view"))) {
  switchView(params.get("view"));
}

async function restoreDocument() {
  const documentId = localStorage.getItem("vlearn_document_id");
  if (!documentId) return;
  try {
    const payload = await api(`/api/documents/${documentId}`);
    showDraft(payload);
    state.approved = Boolean(payload.approved);
    if (state.approved) {
      updatePipeline(4);
      $("#knowledge-card").classList.remove("hidden");
      setStatus(
        "Đã kết nối kho kiến thức trong database",
        "Bạn có thể chuyển sang Học viên và tiếp tục hỏi tài liệu đã lưu.",
        "✅"
      );
    }
  } catch {
    localStorage.removeItem("vlearn_document_id");
    localStorage.removeItem("vlearn_document_approved");
  }
}

restoreDocument();
