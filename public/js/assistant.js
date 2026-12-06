(() => {
    const opener = document.querySelector('#assistant-open');
    const dialog = document.querySelector('#assistant-dialog');
    const form = document.querySelector('#assistant-form');
    const input = document.querySelector('#assistant-message');
    const send = document.querySelector('#assistant-send');
    const log = document.querySelector('#assistant-log');
    const welcome = document.querySelector('#assistant-welcome');
    const conversation = document.querySelector('#assistant-conversation');
    const status = document.querySelector('#assistant-status');
    let history = [];
    let pending;

    function appendMessage(role, text, language) {
        const line = document.createElement('p');
        line.className = 'assistant-message';
        if (role === 'user') line.classList.add('assistant-message--user');
        const label = document.createElement('strong');
        label.lang = 'en';
        label.textContent = role === 'user' ? 'You' : 'Assistant';

        const message = document.createElement('span');
        message.lang = language;
        message.textContent = text;
        line.append(label, message);

        log.append(line);
        return line;
    }

    opener.hidden = false;
    opener.addEventListener('click', () => {
        dialog.showModal();
        input.focus();
    });
    for (const prompt of dialog.querySelectorAll('[data-assistant-prompt]')) {
        prompt.addEventListener('click', () => {
            input.value = prompt.textContent.trim();
            input.focus();
        });
    }
    document.querySelector('#assistant-close').addEventListener('click', () => dialog.close());

    dialog.addEventListener('close', () => {
        pending?.abort();
        pending = undefined;
        history = [];
        form.reset();
        send.removeAttribute('aria-disabled');
        log.replaceChildren();
        log.hidden = true;
        welcome.hidden = false;
        status.textContent = '';
        opener.focus();
    });

    form.addEventListener('submit', async event => {
        event.preventDefault();
        const message = input.value.trim();

        if (pending) return;
        if (!message) {
            status.textContent = 'Enter a question to send.';
            input.focus();
            return;
        }

        const language = document.documentElement.lang || 'en';
        const request = new AbortController();
        pending = request;
        send.setAttribute('aria-disabled', 'true');
        status.textContent = 'Getting a reply…';
        welcome.hidden = true;
        log.hidden = false;
        const outgoing = appendMessage('user', message, language);
        conversation.scrollTop = conversation.scrollHeight;
        input.value = '';
        let completed = false;

        try {
            const response = await fetch('/api/kiosk/assistant', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: request.signal,
                body: JSON.stringify({ message, history, language })
            });

            const result = await response.json();
            if (pending !== request || !dialog.open) return;

            if (!response.ok) {
                const retry = Number(response.headers.get('Retry-After'));
                status.textContent = retry > 0
                    ? 'The assistant is busy. Try again in ' + retry + ' seconds.'
                    : result.error || 'The assistant could not reply. Please try again.';
                return;
            }

            const atLatest = conversation.scrollHeight - conversation.scrollTop - conversation.clientHeight < 24;
            appendMessage('model', result.reply, result.language);
            if (atLatest) conversation.scrollTop = conversation.scrollHeight;
            completed = true;
            history = [
                ...history,
                { role: 'user', text: message },
                { role: 'model', text: result.reply }
            ].slice(-6);

            status.textContent = '';
        } catch {
            if (pending === request && dialog.open) {
                status.textContent = 'The assistant could not reply. Please try again.';
            }
        } finally {
            if (pending === request) {
                pending = undefined;
                send.removeAttribute('aria-disabled');
                if (!completed) {
                    outgoing.remove();
                    if (!input.value) input.value = message;
                    if (!history.length) {
                        log.hidden = true;
                        welcome.hidden = false;
                    }
                }
            }
        }
    });
})();