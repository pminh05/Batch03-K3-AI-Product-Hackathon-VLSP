const state = {
  selectedFile: null,
  processing: false,
  knowledgeReady: false,
  documentId: null,
  draftId: null,
  aiDraft: null,
  pageCount: 0,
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
      <p>Chào Minh Anh! 👋 Mình đã đọc xong tài liệu <strong>Product Thinking — Day 02</strong>.</p>
      <p>Bạn muốn ôn nhanh phần nào trước buổi học hôm nay?</p>
      <div class="source-chip">📚 Nguồn: 64 trang bài giảng</div>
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

const answers = [
  {
    match: /tóm tắt|ý quan trọng|trọng tâm/i,
    hard: false,
    answer: `
      <p><strong>5 ý trọng tâm của buổi trước:</strong></p>
      <p>1. Bắt đầu từ pain thật, không bắt đầu từ công nghệ.<br>
      2. Viết JTBD theo cấu trúc <em>động từ + đối tượng + bối cảnh</em>.<br>
      3. Chọn mức tự động hoá theo chi phí khi AI sai.<br>
      4. Định nghĩa “tốt” thành tiêu chí đo được.<br>
      5. Luôn kiểm thử cả happy path và failure case.</p>
    `,
    source: "T01-049 → T01-078 · T03-078 → T03-091"
  },
  {
    match: /jtbd|job to be done/i,
    hard: false,
    answer: `
      <p><strong>JTBD</strong> là công việc mà người dùng thực sự muốn hoàn thành, độc lập với công cụ.</p>
      <p>Ví dụ: học viên không “muốn dùng AI tutor”; họ muốn <em>tìm lại đúng đoạn giảng viên giải thích một khái niệm mà không phải tua cả buổi học</em>.</p>
    `,
    source: "Slide 18–24 · T01-071 → T01-078"
  },
  {
    match: /augment|conditional|automate|tự động/i,
    hard: true,
    answer: `
      <p><strong>Ba mức tự động hoá khác nhau ở quyền quyết định:</strong></p>
      <p>• <strong>Augment:</strong> AI gợi ý, người dùng duyệt — hợp khi sai rất đắt.<br>
      • <strong>Conditional:</strong> AI tự làm khi đủ căn cứ, chuyển người khi mơ hồ.<br>
      • <strong>Automate:</strong> AI tự làm toàn bộ — chỉ hợp khi lỗi dễ phát hiện và sửa rẻ.</p>
      <p>Với tutor có trích dẫn, <strong>Conditional</strong> là lựa chọn an toàn hơn.</p>
    `,
    source: "Slide 41–48 · T02-019 → T02-032"
  },
  {
    match: /quiz|câu hỏi kiểm tra/i,
    hard: true,
    answer: `
      <p><strong>Mini quiz 🧩</strong></p>
      <p>Một AI tự gửi email cho học viên. Nếu gửi sai, hậu quả khó thu hồi. Bạn nên chọn Augment, Conditional hay Automate — và vì sao?</p>
      <p><em>Gợi ý: hãy bắt đầu từ cost-of-error.</em></p>
    `,
    source: "Slide 45 · T03-088 → T03-091"
  },
  {
    match: /chuẩn bị|buổi tiếp|bài mới|học tiếp/i,
    hard: true,
    answer: `
      <p>Để chuẩn bị cho buổi tiếp theo, bạn nên nắm chắc ba phần:</p>
      <p>① Problem statement không chứa giải pháp.<br>
      ② Bốn lớp failure: nguồn sự thật, mơ hồ, ngoài phạm vi và lỗi domain.<br>
      ③ Cách tạo golden set có cả case thường lẫn case hiểm.</p>
      <p>Mình khuyên ôn lại phần <strong>Automation</strong> trước — đây là mắt xích nối cả ba nội dung.</p>
    `,
    source: "Lộ trình Day 02 · Slide 58–64"
  }
];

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
    "Đang đọc 64 trang và nhận diện tiêu đề, bảng biểu, ghi chú...",
    "LLM đang nhóm nội dung thành 6 chủ đề và tạo 28 đoạn kiến thức nháp..."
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
    persistenceMessage = "Bản nháp đã lưu ở Supabase với trạng thái chờ giảng viên duyệt.";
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

const regeneratedDrafts = [
  {
    title: "Jobs To Be Done — Góc nhìn người học",
    summary: `JTBD mô tả kết quả mà người dùng muốn đạt được, không phải tên tính năng hay công nghệ.

Với học viên, một job phù hợp là: “Nắm lại đúng kiến thức trọng tâm của buổi trước trong vài phút để theo kịp bài mới.” Cách viết nên gồm động từ, đối tượng và bối cảnh.`
  },
  {
    title: "Jobs To Be Done (JTBD)",
    summary: `Jobs To Be Done giúp đội sản phẩm chuyển trọng tâm từ “xây tính năng gì” sang “người dùng đang cố hoàn thành việc gì”.

Một job tốt phải độc lập với giải pháp, đủ cụ thể để quan sát và được viết theo cấu trúc: động từ + đối tượng + bối cảnh.`
  }
];

let regenerationCount = 0;

regenerateButton.addEventListener("click", async () => {
  if (state.processing) return;
  state.processing = true;
  regenerateButton.disabled = true;
  approveButton.disabled = true;
  regenerateButton.innerHTML = "<span>✦</span> LLM đang tạo lại...";
  reviewStatus.innerHTML = `
    <span>🪄</span>
    <p><strong>Đang tạo một phương án khác</strong><small>Bản hiện tại chưa được lưu vào database.</small></p>
  `;
  await wait(1100);
  const draft = regeneratedDrafts[regenerationCount % regeneratedDrafts.length];
  regenerationCount += 1;
  topicTitle.value = draft.title;
  topicSummary.value = draft.summary;
  let persistedVersion = regenerationCount + 1;
  if (state.backendAvailable && state.documentId) {
    try {
      const storedDraft = await createStoredDraft();
      persistedVersion = storedDraft.version;
    } catch (error) {
      state.backendAvailable = false;
      console.warn("Không thể lưu bản nháp tạo lại:", error);
    }
  }
  draftVersion.textContent = `Bản nháp #${persistedVersion}`;
  regenerateButton.innerHTML = "<span>↻</span> Tạo lại bằng LLM";
  regenerateButton.disabled = false;
  approveButton.disabled = false;
  reviewStatus.innerHTML = `
    <span>👀</span>
    <p><strong>Đã tạo bản nháp mới — vui lòng kiểm tra lại</strong><small>Mọi chỉnh sửa trực tiếp của giảng viên sẽ được giữ khi phê duyệt.</small></p>
  `;
  state.processing = false;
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

function addTrace(isHard) {
  const trace = document.createElement("div");
  trace.className = "retrieval-trace";
  trace.innerHTML = `
    <strong>${isHard ? "🧠 Câu hỏi cần suy luận thêm" : "🔎 Đang tìm trong kho kiến thức"}</strong>
    <div class="trace-steps">
      <span>Database</span><b>→</b><span>3 đoạn liên quan</span>
      ${isHard ? "<b>→</b><span>LLM tổng hợp lần 2</span>" : ""}
      <b>→</b><span>Câu trả lời có nguồn</span>
    </div>
  `;
  chatMessages.appendChild(trace);
}

function addAssistantMessage(answer) {
  const row = document.createElement("div");
  row.className = "message-row assistant-row";
  row.innerHTML = `
    <div class="tiny-avatar">✦</div>
    <div class="message assistant-message">
      ${answer.answer}
      <div class="source-chip">📎 Nguồn: ${answer.source}</div>
    </div>
  `;
  chatMessages.appendChild(row);
}

function findAnswer(question, databaseSearch) {
  if (databaseSearch?.results?.length) {
    const result = databaseSearch.results[0];
    const citation = result.citation || {};
    const pageLabel = citation.pageStart
      ? `Slide ${citation.pageStart}${citation.pageEnd ? `–${citation.pageEnd}` : ""}`
      : "Kho kiến thức đã duyệt";
    return {
      hard: databaseSearch.needsLlmSynthesis,
      fromDatabase: true,
      answer: `<p>${escapeHtml(result.content).replaceAll("\n", "<br>")}</p>`,
      source: `${pageLabel} · Nội dung đã được giảng viên duyệt`
    };
  }

  return answers.find((item) => item.match.test(question)) || {
    hard: true,
    answer: `
      <p>Mình chưa tìm thấy đoạn nào đủ chắc để trả lời trực tiếp câu hỏi này.</p>
      <p>Bạn có thể hỏi cụ thể hơn theo một chủ đề trong tài liệu, ví dụ <strong>JTBD</strong>, <strong>automation</strong> hoặc <strong>evaluation</strong>. Mình sẽ không đoán khi thiếu căn cứ. 🌱</p>
    `,
    source: "Không có nguồn phù hợp trong tài liệu"
  };
}

async function searchKnowledge(question) {
  if (state.backendAvailable === false) return null;
  try {
    return await apiRequest("/api/knowledge/search", {
      method: "POST",
      body: JSON.stringify({ question, limit: 3 })
    });
  } catch (error) {
    state.backendAvailable = false;
    console.warn("Không thể tìm trên Supabase, dùng phản hồi demo:", error);
    return null;
  }
}

async function askQuestion(question) {
  const cleanQuestion = question.trim();
  if (!cleanQuestion) return;

  addUserMessage(cleanQuestion);
  chatInput.value = "";
  chatInput.style.height = "auto";
  chatMessages.scrollTop = chatMessages.scrollHeight;

  const thinking = addThinking();
  await wait(650);
  thinking.remove();

  const databaseSearch = await searchKnowledge(cleanQuestion);
  const answer = findAnswer(cleanQuestion, databaseSearch);
  addTrace(answer.hard);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  await wait(answer.hard ? 900 : 550);
  addAssistantMessage(answer);
  chatMessages.scrollTop = chatMessages.scrollHeight;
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
