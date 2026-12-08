'use strict';

const loading = document.querySelector('#loading');
const error = document.querySelector('#error');
const privacy = document.querySelector('#privacy');
const toggle = document.querySelector('#privacy-toggle');
const connectionState = document.querySelector('#connection-state');
const formatter = new Intl.NumberFormat('ru-RU');

const statusText = {
  loading: 'Подключение к MAX',
  ready: 'Веб-клиент открыт',
  unavailable: 'MAX недоступен',
  clearing: 'Очистка локального сеанса'
};

window.whiteMax.watchState(state => {
  const clearing = state.phase === 'clearing';
  const showPrivacy = state.privacy && !clearing;
  document.body.classList.toggle('is-mac', state.mac);
  document.querySelector('#connection-dot').dataset.phase = state.phase;
  if (connectionState.textContent !== statusText[state.phase]) {
    connectionState.textContent = statusText[state.phase];
  }
  toggle.disabled = clearing;
  toggle.setAttribute('aria-expanded', String(showPrivacy));
  document.querySelector('#privacy-toggle-title').textContent = showPrivacy ? 'К чатам' : 'Защита';
  document.querySelector('#blocked-count').textContent = formatter.format(state.blocked);
  privacy.hidden = !showPrivacy;
  loading.hidden = showPrivacy || (state.phase !== 'loading' && !clearing);
  error.hidden = showPrivacy || state.phase !== 'unavailable';
  document.querySelector('#loading-title').textContent = statusText[state.phase];
  document.querySelector('#loading-detail').textContent = clearing
    ? 'Удаляем данные веб-сеанса с этого Mac.'
    : 'Открываем официальный экран MAX.';
  document.querySelector('#error-detail').textContent = state.error ||
    'Не удалось открыть web.max.ru. Проверьте подключение и попробуйте ещё раз.';
});

toggle.addEventListener('click', window.whiteMax.togglePrivacy);
document.querySelector('#reload').addEventListener('click', window.whiteMax.reload);
document.querySelector('#policy').addEventListener('click', window.whiteMax.openPolicy);
document.querySelector('#clear').addEventListener('click', window.whiteMax.clearSession);
