(() => {
    const badges = new Map(
        Array.from(document.querySelectorAll('[data-order-status-id]'),
            badge => [badge.dataset.orderStatusId, badge])
    );
    if (badges.size === 0) return;

    const params = new URLSearchParams({ ids: [...badges.keys()].join(',') });

    async function refreshStatuses() {
        try {
            if (document.hidden) return;
            const response = await fetch('/api/orders/status?' + params, {
                cache: 'no-store',
                signal: AbortSignal.timeout(5000)
            });
            if (!response.ok) return;

            for (const { order_id, done } of await response.json()) {
                const badge = badges.get(String(order_id));
                const status = done ? 'done' : 'in-progress';
                if (!badge || badge.dataset.status === status) continue;

                badge.dataset.status = status;
                for (const label of badge.querySelectorAll('[data-status-label]')) {
                    label.hidden = label.dataset.statusLabel !== status;
                }
            }
        } catch {
            // Keep the last displayed status and retry on the next poll.
        } finally {
            setTimeout(refreshStatuses, 3000);
        }
    }

    refreshStatuses();
})();
