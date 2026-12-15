const STUDY_CARDS = [
  {
    subject: "สังคมศึกษา ม.6",
    front: "หน้าที่พื้นฐานของปวงชนชาวไทยตามรัฐธรรมนูญมีลักษณะอย่างไร?",
    back: "เป็นสิ่งที่กฎหมายบังคับให้พลเมืองต้องปฏิบัติ เช่น พิทักษ์รักษาชาติ ศาสนา พระมหากษัตริย์ ปฏิบัติตามกฎหมาย และเสียภาษีอากร"
  },
  {
    subject: "กฎหมายที่ประชาชนควรรู้ ม.4",
    front: "นิติกรรม คืออะไร?",
    back: "การกระทำที่ชอบด้วยกฎหมายและด้วยใจสมัคร มุ่งโดยตรงต่อการผูกนิติสัมพันธ์ขึ้นระหว่างบุคคล เพื่อก่อ เปลี่ยนแปลง โอน สงวน หรือระงับซึ่งสิทธิ"
  },
  {
    subject: "เงินทองของมีค่า ม.6",
    front: "หลักการสำรองเงินฉุกเฉินเบื้องต้นควรมีสัดส่วนเท่าใด?",
    back: "โดยทั่วไปแนะนำให้มีเงินสำรองเผื่อฉุกเฉินประมาณ 3–6 เท่าของค่าใช้จ่ายจำเป็นต่อเดือน ในสินทรัพย์ที่มีสภาพคล่องสูง"
  }
];

const MINI_QUIZ = [
  {
    subject: "เงินทองของมีค่า ม.6",
    question: "ข้อใดช่วยลดความเสี่ยงจากการซื้อสินทรัพย์ที่ราคาผันผวนได้ง่ายที่สุด?",
    choices: ["ทุ่มซื้อทั้งหมดครั้งเดียวตอนราคาขึ้นสูงสุด", "ทยอยลงทุนสม่ำเสมอตามรอบเวลาและกระจายความเสี่ยง", "กู้เงินระยะสั้นมาซื้อสินทรัพย์เสี่ยงสูง"],
    answerIndex: 1
  },
  {
    subject: "กฎหมายที่ประชาชนควรรู้ ม.4",
    question: "ผู้เยาว์ทำนิติกรรมใดได้โดยลำพังโดยทั่วไป?",
    choices: ["การทำนิติกรรมที่เป็นการได้ไปซึ่งสิทธิหรือหลุดพ้นจากหน้าที่โดยไม่มีเงื่อนไข", "การกู้ยืมเงินจำนวนมาก", "การทำสัญญาซื้อขายที่ดิน"],
    answerIndex: 0
  }
];

let cardIndex = 0;
let showCardBack = false;

function renderFlashcard() {
  const card = STUDY_CARDS[cardIndex];
  const body = document.getElementById("studyBody");
  body.innerHTML = `
    <div class="text-xs text-indigo-600 font-semibold">${card.subject} • การ์ดที่ ${cardIndex + 1}/${STUDY_CARDS.length}</div>
    <div onclick="flipFlashcard()" class="cursor-pointer min-h-[180px] p-6 rounded-2xl bg-slate-50 border-2 border-dashed border-indigo-200 flex flex-col justify-center items-center text-center space-y-3">
      <p class="text-base sm:text-lg font-bold text-slate-900">${showCardBack ? card.back : card.front}</p>
      <span class="text-xs text-slate-400">${showCardBack ? "แตะเพื่อดูคำถาม" : "แตะเพื่อดูคำเฉลย"}</span>
    </div>
    <div class="flex justify-between gap-2">
      <button onclick="prevCard()" class="px-4 py-2 text-sm rounded-xl border border-slate-300 hover:bg-slate-50">ก่อนหน้า</button>
      <button onclick="nextCard()" class="px-4 py-2 text-sm rounded-xl bg-indigo-600 text-white hover:bg-indigo-700">การ์ดถัดไป</button>
    </div>
  `;
}

function flipFlashcard() {
  showCardBack = !showCardBack;
  renderFlashcard();
}

function nextCard() {
  cardIndex = (cardIndex + 1) % STUDY_CARDS.length;
  showCardBack = false;
  renderFlashcard();
}

function prevCard() {
  cardIndex = (cardIndex - 1 + STUDY_CARDS.length) % STUDY_CARDS.length;
  showCardBack = false;
  renderFlashcard();
}

function renderMiniQuiz() {
  const body = document.getElementById("studyBody");
  body.innerHTML = MINI_QUIZ.map((q, qIdx) => `
    <div class="p-4 rounded-xl border border-slate-200 space-y-2">
      <div class="text-xs font-semibold text-indigo-600">${q.subject}</div>
      <p class="text-sm font-bold text-slate-900">${qIdx + 1}. ${q.question}</p>
      <div class="space-y-1.5">
        ${q.choices.map((c, cIdx) => `
          <button onclick="checkAnswer(${qIdx}, ${cIdx}, this)" class="w-full text-left px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 hover:bg-slate-50 transition">
            ${c}
          </button>
        `).join("")}
      </div>
      <p id="quizFeedback-${qIdx}" class="text-xs font-medium text-slate-600 pt-1"></p>
    </div>
  `).join("");
}

function checkAnswer(qIdx, cIdx, btnEl) {
  const q = MINI_QUIZ[qIdx];
  const feedback = document.getElementById(`quizFeedback-${qIdx}`);
  if (cIdx === q.answerIndex) {
    btnEl.classList.add("bg-emerald-50", "border-emerald-400", "text-emerald-900");
    feedback.textContent = "ถูกต้องครับ! ทบทวนแนวคิดนี้ได้ดีมาก";
  } else {
    btnEl.classList.add("bg-rose-50", "border-rose-400", "text-rose-900");
    feedback.textContent = `ยังไม่ตรงนะครับ คำตอบที่ถูกต้องคือ: ${q.choices[q.answerIndex]}`;
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const studyModal = document.getElementById("studyModal");
  const tabFlash = document.getElementById("tabFlashcard");
  const tabQuiz = document.getElementById("tabQuiz");

  document.getElementById("btnOpenStudy").addEventListener("click", () => {
    studyModal.classList.remove("hidden");
    studyModal.classList.add("flex");
    renderFlashcard();
  });

  document.getElementById("closeStudy").addEventListener("click", () => {
    studyModal.classList.add("hidden");
    studyModal.classList.remove("flex");
  });

  tabFlash.addEventListener("click", () => {
    tabFlash.className = "px-3 py-1.5 text-xs sm:text-sm rounded-lg bg-indigo-600 text-white";
    tabQuiz.className = "px-3 py-1.5 text-xs sm:text-sm rounded-lg bg-slate-100 text-slate-700";
    renderFlashcard();
  });

  tabQuiz.addEventListener("click", () => {
    tabQuiz.className = "px-3 py-1.5 text-xs sm:text-sm rounded-lg bg-indigo-600 text-white";
    tabFlash.className = "px-3 py-1.5 text-xs sm:text-sm rounded-lg bg-slate-100 text-slate-700";
    renderMiniQuiz();
  });
});
