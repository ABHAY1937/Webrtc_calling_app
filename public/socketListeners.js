/**
 * socketListeners.js — with room-code auto-answer support
 * All original events preserved exactly. Added room matching logic.
 */

// Room state (set by index.html lobby)
let currentRoomCode = null;
let isCallerRole    = false;

// ── On connect: existing offers ──────────────────────────────────────────────
socket.on('availableOffers', offers => {
  const roomOffer = currentRoomCode
    ? offers.find(o => o.roomCode === currentRoomCode)
    : null;
  if (roomOffer && !isCallerRole) {
    log('Room offer found — auto-answering');
    answerOffer(roomOffer);
  } else {
    createOfferEls(offers);
  }
});

// ── New offer appeared while we're on the page ───────────────────────────────
socket.on('newOfferAwaiting', offers => {
  const roomOffer = currentRoomCode
    ? offers.find(o => o.roomCode === currentRoomCode)
    : null;
  if (roomOffer && !isCallerRole) {
    log('Room offer arrived — auto-answering');
    document.querySelector('#answer').innerHTML = '';
    answerOffer(roomOffer);
  } else {
    createOfferEls(offers);
  }
});

// ── Our offer was answered ────────────────────────────────────────────────────
socket.on('answerResponse', offerObj => {
  showWaiting(false);
  updateRemoteLabel(offerObj.answererUserName);
  addAnswer(offerObj);
});

// ── ICE candidate ─────────────────────────────────────────────────────────────
socket.on('receivedIceCandidateFromServer', iceCandidate => {
  addNewIceCandidate(iceCandidate);
});

socket.on('peerHungUp', () => {
  log('Other person hung up');
  doHangUp();
});

// ── Original createOfferEls (fallback / manual mode) ─────────────────────────
function createOfferEls(offers) {
  const answerEl = document.querySelector('#answer');
  if (!answerEl) return;
  offers.forEach(o => {
    if (o.offererUserName === userName) return;
    if (document.querySelector(`[data-offerer="${o.offererUserName}"]`)) return;
    const div = document.createElement('div');
    div.className = 'd-inline-block me-1';
    div.setAttribute('data-offerer', o.offererUserName);
    div.innerHTML = `<button class="btn btn-success btn-sm">📲 Answer ${o.offererUserName}</button>`;
    div.addEventListener('click', () => { answerEl.innerHTML = ''; answerOffer(o); });
    answerEl.appendChild(div);
  });
}