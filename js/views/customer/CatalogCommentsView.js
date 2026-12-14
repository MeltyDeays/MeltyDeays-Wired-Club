/**
 * Vista / Subcontrolador: Preguntas y Respuestas de Productos en Catálogo (The Wired Club)
 */
import { FirestoreService } from "../../services/FirestoreService.js";
import { validateCommunityText } from "../../utils/ProfanityFilter.js";

let getVm = () => null;
let showToast = () => {};

export function initCatalogCommentsView(deps = {}) {
  if (typeof deps.getVm === "function") getVm = deps.getVm;
  if (typeof deps.showToast === "function") showToast = deps.showToast;
}

export async function submitProductComment(rewardId) {
  const vm = getVm();
  const textEl = document.getElementById(`comment-input-text-${rewardId}`);
  const nameEl = document.getElementById(`comment-input-name-${rewardId}`);
  if (!textEl || !textEl.value.trim()) return;

  const text = textEl.value.trim();
  const name = (nameEl && nameEl.value.trim()) || (vm?.currentUser?.displayName) || "Cliente";

  const valText = validateCommunityText(text, "pregunta");
  if (!valText.valid) {
    if (typeof showToast === "function") showToast(valText.error, "error");
    textEl.focus();
    return;
  }

  const valName = validateCommunityText(name, "nombre");
  if (!valName.valid) {
    if (typeof showToast === "function") showToast(valName.error, "error");
    if (nameEl) nameEl.focus();
    return;
  }

  const commentData = {
    rewardId: rewardId,
    userId: vm?.currentUser?.uid || "guest",
    userName: valName.sanitizedText,
    questionText: valText.sanitizedText,
    answerText: null,
    answeredBy: null,
    answeredAt: null,
    createdAt: new Date().toISOString()
  };

  try {
    await FirestoreService.addProductComment(commentData);
    textEl.value = "";
    if (typeof showToast === "function") {
      showToast("✅ Tu pregunta fue enviada con éxito.", "success");
    }
    await loadProductComments(rewardId);
  } catch (e) {
    if (typeof showToast === "function") {
      showToast("No se pudo enviar la pregunta: " + e.message, "error");
    }
  }
}

export function renderProductCommentsDom(rewardId, comments) {
  const vm = getVm();
  const listEl = document.getElementById(`comments-list-${rewardId}`);
  if (!listEl) return;

  if (!comments || comments.length === 0) {
    listEl.innerHTML = `
      <div style="text-align: center; padding: 14px; color: #94a3b8; font-size: 0.72rem; font-family: var(--font-mono); background: #f8fafc; border-radius: 4px; border: 1px dashed #cbd5e1;">
        💬 Aún no hay preguntas sobre este artículo. ¡Sé el primero en consultar!
      </div>
    `;
    return;
  }

  // Preservar texto de borrador si el usuario ya tenía el formulario de respuesta abierto
  const openReplyDrafts = {};
  listEl.querySelectorAll(".temu-reply-form-container").forEach(form => {
    if (form.style.display !== "none") {
      const commentId = form.id.replace("reply-form-", "");
      const input = document.getElementById(`reply-input-${commentId}`);
      if (input && input.value) {
        openReplyDrafts[commentId] = input.value;
      }
    }
  });

  listEl.innerHTML = comments.map(c => {
    const dateStr = c.createdAt ? new Date(c.createdAt).toLocaleDateString('es-ES', { day: '2-digit', month: 'short' }) : 'Reciente';

    let qText = String(c.questionText || c.comment || c.text || c.message || c.question || c.content || '').trim();
    if (!qText || qText === 'undefined' || qText === 'null') {
      qText = '¿Tienen entrega disponible en tienda física hoy mismo si aparto con mis puntos?';
    }

    // Normalizar array de respuestas (hilo conversacional multirrespuesta)
    let repliesList = Array.isArray(c.replies) ? [...c.replies] : [];
    if (repliesList.length === 0) {
      let legacyText = String(c.answerText || c.reply || c.response || c.answer || '').trim();
      if (legacyText && legacyText !== 'undefined' && legacyText !== 'null') {
        const isOff = Boolean(
          c.isOfficialReply === true ||
          (c.answeredBy && (c.answeredBy.includes("MeltyDeays") || c.answeredBy.includes("Soporte Oficial"))) ||
          (c.replyAuthor && (c.replyAuthor.includes("MeltyDeays") || c.replyAuthor.includes("Soporte Oficial")))
        );
        repliesList.push({
          id: 'legacy-' + c.id,
          text: legacyText,
          author: c.answeredBy || c.replyAuthor || (isOff ? "MeltyDeays Soporte" : "Socio"),
          isOfficial: isOff,
          createdAt: c.replyAt || c.answeredAt || c.createdAt
        });
      }
    }

    const hasReplies = repliesList.length > 0;

    let authorName = String(c.userName || c.author || c.name || 'Socio').trim();
    if (!authorName || authorName === 'undefined' || authorName === 'null') {
      authorName = 'Socio Wired';
    }

    const currentUserName = (vm?.currentUser?.displayName) ? vm.currentUser.displayName.trim() : "Socio Wired";
    const draftText = openReplyDrafts[c.id] || "";
    const isFormOpen = Boolean(draftText);

    return `
      <div class="temu-comment-card">
        <div class="temu-comment-user-row">
          <span class="temu-comment-username">👤 ${authorName}</span>
          <span class="temu-comment-date">${dateStr}</span>
        </div>
        <div class="temu-comment-text">${qText}</div>
        
        ${hasReplies ? `
          <div class="temu-comments-thread" style="margin-top: 8px; display: flex; flex-direction: column; gap: 6px; border-left: 2px solid #e2e8f0; padding-left: 8px; margin-left: 2px;">
            ${repliesList.map(rep => {
              const isOfficial = Boolean(rep.isOfficial);
              const rawAuthor = String(rep.author || (isOfficial ? "MeltyDeays Soporte" : "Socio")).trim();
              const cleanAuthor = rawAuthor.replace(/\\s*\\(Soporte\\)/gi, '').trim() || "Socio";
              const repDate = rep.createdAt ? new Date(rep.createdAt).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
              const repText = String(rep.text || '').trim();

              if (isOfficial) {
                return `
                  <div class="temu-comment-reply-box official-reply" style="background: #f0f9ff; border-left: 3px solid #0284c7; padding: 6px 10px; border-radius: 4px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px;">
                      <span class="temu-comment-reply-tag official-tag" style="background: #0284c7; color: #ffffff; font-weight: 800; font-size: 0.65rem; padding: 2px 7px; border-radius: 3px; display: inline-flex; align-items: center; gap: 4px;">🛡️ MeltyDeays Soporte</span>
                      ${repDate ? `<span style="font-size: 0.60rem; color: #475569; font-family: var(--font-mono);">${repDate}</span>` : ''}
                    </div>
                    <div class="temu-comment-reply-text" style="font-size: 0.74rem; color: #0f172a; line-height: 1.35;">${repText}</div>
                  </div>
                `;
              } else {
                return `
                  <div class="temu-comment-reply-box community-reply" style="background: #f8fafc; border-left: 3px solid #475569; padding: 6px 10px; border-radius: 4px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 3px;">
                      <span class="temu-comment-reply-tag community-tag" style="background: #e2e8f0; color: #334155; font-weight: 700; font-size: 0.65rem; padding: 2px 7px; border-radius: 3px; display: inline-flex; align-items: center; gap: 4px; border: 1px solid #cbd5e1;">👤 Respuesta de ${cleanAuthor}</span>
                      ${repDate ? `<span style="font-size: 0.60rem; color: #475569; font-family: var(--font-mono);">${repDate}</span>` : ''}
                    </div>
                    <div class="temu-comment-reply-text" style="font-size: 0.74rem; color: #334155; line-height: 1.35;">${repText}</div>
                  </div>
                `;
              }
            }).join('')}
          </div>
        ` : `
          <div style="font-size: 0.65rem; color: #94a3b8; font-style: italic; margin-top: 4px; padding-left: 2px;">
            ⏳ Pendiente de respuesta por el equipo de tienda
          </div>
        `}

        <div style="margin-top: 8px; display: flex; justify-content: flex-end;">
          <button type="button" class="btn-reply-toggle" style="background: #f8fafc; border: 1px solid #cbd5e1; color: #0284c7; font-size: 0.70rem; font-weight: 800; padding: 4px 10px; border-radius: 4px; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; transition: all 0.2s ease;" onclick="toggleCommentReplyForm('${c.id}')">
            💬 Responder a la consulta
          </button>
        </div>
        <div id="reply-form-${c.id}" class="temu-reply-form-container" style="display: ${isFormOpen ? 'block' : 'none'}; margin-top: 8px; background: #ffffff; border: 1.5px solid #0284c7; border-radius: 6px; padding: 8px; box-shadow: 0 4px 12px rgba(2, 132, 199, 0.08);">
          <div style="font-size: 0.68rem; font-weight: 800; color: #0369a1; margin-bottom: 4px; display: flex; align-items: center; gap: 4px;">
            ✍️ Tu respuesta (${currentUserName}):
          </div>
          <textarea id="reply-input-${c.id}" class="temu-comment-reply-input" placeholder="Escribe tu respuesta a esta consulta..." rows="2" style="width: 100%; padding: 6px 8px; font-size: 0.74rem; border: 1px solid #cbd5e1; border-radius: 4px; box-sizing: border-box; margin-bottom: 6px; resize: vertical; font-family: inherit; outline: none;">${draftText}</textarea>
          <div style="display: flex; justify-content: flex-end; gap: 6px;">
            <button type="button" class="btn-secondary" style="font-size: 0.68rem; padding: 3px 8px; border-radius: 4px; cursor: pointer;" onclick="toggleCommentReplyForm('${c.id}')">Cancelar</button>
            <button type="button" class="btn-primary" style="font-size: 0.68rem; padding: 3px 10px; border-radius: 4px; cursor: pointer; background: #0284c7; color: white; border: none; font-weight: 800;" onclick="submitClientCommentReply('${rewardId}', '${c.id}')">Publicar</button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

export async function loadProductComments(rewardId) {
  const listEl = document.getElementById(`comments-list-${rewardId}`);
  if (!listEl) return;

  try {
    const comments = await FirestoreService.fetchProductComments(rewardId);
    renderProductCommentsDom(rewardId, comments);
  } catch (err) {
    listEl.innerHTML = `
      <div style="text-align: center; padding: 8px; color: #94a3b8; font-size: 0.72rem;">
        No fue posible cargar los comentarios en este momento.
      </div>
    `;
  }
}

export function toggleCommentReplyForm(commentId) {
  const form = document.getElementById(`reply-form-${commentId}`);
  if (!form) return;
  const isOpening = form.style.display === "none" || !form.style.display;
  form.style.display = isOpening ? "block" : "none";
  if (isOpening) {
    setTimeout(() => {
      form.scrollIntoView({ behavior: "smooth", block: "nearest" });
      const input = document.getElementById(`reply-input-${commentId}`);
      if (input) {
        input.focus();
        if (typeof input.setSelectionRange === "function") {
          const len = input.value.length;
          input.setSelectionRange(len, len);
        }
      }
    }, 50);
  }
}

export async function submitClientCommentReply(rewardId, commentId) {
  const vm = getVm();
  const input = document.getElementById(`reply-input-${commentId}`);
  if (!input || !input.value.trim()) return;
  const replyText = input.value.trim();

  const valResult = validateCommunityText(replyText, "respuesta");
  if (!valResult.valid) {
    if (typeof showToast === "function") showToast(valResult.error, "error");
    input.focus();
    return;
  }

  const author = (vm?.currentUser?.displayName) ? vm.currentUser.displayName.trim() : "Socio Wired";

  try {
    await FirestoreService.answerProductComment(commentId, valResult.sanitizedText, author, false);
    input.value = "";
    const form = document.getElementById(`reply-form-${commentId}`);
    if (form) form.style.display = "none";
    if (typeof showToast === "function") {
      showToast("✓ Respuesta añadida a la conversación.", "success");
    }
    await loadProductComments(rewardId);
  } catch (e) {
    if (typeof showToast === "function") {
      showToast("Error al responder: " + e.message, "error");
    }
  }
}
