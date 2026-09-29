import { useEffect, useRef, useState } from "react";

interface PaymentCatalog {
  enabled: boolean;
  balance: number;
  debt: number;
  terms: { version: string; url: string };
  supportUrl: string;
  packages: Array<{
    code: string;
    title: string;
    credits: number;
    stars: number;
  }>;
}

interface PaymentOrderResponse {
  order: { id: string; status: string };
  invoiceUrl: string;
}

export function Payments({
  apiUrl,
  initData,
  onClose,
}: {
  apiUrl: string;
  initData: string;
  onClose: () => void;
}) {
  const [catalog, setCatalog] = useState<PaymentCatalog | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const pollTimer = useRef<number | null>(null);

  const headers = { "x-telegram-init-data": initData };

  async function loadCatalog() {
    const response = await fetch(`${apiUrl}/payments/catalog`, { headers });
    if (!response.ok) throw new Error("Не удалось загрузить баланс");
    setCatalog((await response.json()) as PaymentCatalog);
  }

  useEffect(() => {
    void loadCatalog().catch((error) => setMessage(error.message));
    return () => {
      if (pollTimer.current !== null) window.clearTimeout(pollTimer.current);
    };
  }, [apiUrl, initData]);

  async function buy(productCode: string) {
    if (!catalog || !accepted || busyCode) return;
    setBusyCode(productCode);
    setMessage(null);
    try {
      const response = await fetch(`${apiUrl}/payments/orders`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          productCode,
          idempotencyKey: crypto.randomUUID(),
          acceptedTermsVersion: catalog.terms.version,
        }),
      });
      if (!response.ok) throw new Error("Не удалось создать счёт");
      const data = (await response.json()) as PaymentOrderResponse;
      const openInvoice = window.Telegram?.WebApp?.openInvoice;
      if (!openInvoice) throw new Error("Откройте оплату внутри Telegram");
      openInvoice(data.invoiceUrl, (status) => {
        if (status === "paid" || status === "pending") {
          setMessage("Проверяем платёж…");
          void pollOrder(data.order.id, 0);
        } else {
          setBusyCode(null);
          setMessage(status === "cancelled" ? "Оплата отменена" : "Оплата не прошла");
        }
      });
    } catch (error) {
      setBusyCode(null);
      setMessage(error instanceof Error ? error.message : "Ошибка оплаты");
    }
  }

  async function pollOrder(orderId: string, attempt: number) {
    try {
      const response = await fetch(`${apiUrl}/payments/orders/${orderId}`, { headers });
      if (!response.ok) throw new Error("order status failed");
      const data = (await response.json()) as {
        order: { status: string };
        balance: number;
        debt: number;
      };
      if (data.order.status === "paid") {
        setCatalog((current) => current && ({ ...current, balance: data.balance, debt: data.debt }));
        setBusyCode(null);
        setMessage("Готово — кредиты начислены");
        return;
      }
      if (["failed", "expired", "refunded"].includes(data.order.status)) {
        setBusyCode(null);
        setMessage(`Платёж завершён со статусом: ${data.order.status}`);
        return;
      }
    } catch {
      // A transient API failure is retried below while the order is unsettled.
    }
    if (attempt >= 60) {
      setBusyCode(null);
      setMessage("Платёж ещё обрабатывается. Баланс обновится автоматически.");
      return;
    }
    pollTimer.current = window.setTimeout(() => void pollOrder(orderId, attempt + 1), 2_000);
  }

  return (
    <div className="payments-screen">
      <header className="header">
        <button type="button" className="btn secondary" onClick={onClose}>←</button>
        <h1>Баланс</h1>
        <span />
      </header>
      <main className="payments-content">
        {!catalog ? (
          <p>{message ?? "Загрузка…"}</p>
        ) : (
          <>
            <section className="balance-card">
              <strong>{catalog.balance}</strong>
              <span>кредитов</span>
              {catalog.debt > 0 && <small>Долг после возврата: {catalog.debt}</small>}
            </section>
            {!catalog.enabled && <p>Платежи временно недоступны.</p>}
            <div className="payment-packages">
              {catalog.packages.map((item) => (
                <button
                  type="button"
                  className="payment-package"
                  key={item.code}
                  disabled={!catalog.enabled || !accepted || busyCode !== null}
                  onClick={() => void buy(item.code)}
                >
                  <span>{item.title}</span>
                  <strong>{item.credits} кредитов</strong>
                  <span>{item.stars} ⭐</span>
                </button>
              ))}
            </div>
            <label className="terms-check">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(event) => setAccepted(event.target.checked)}
              />
              <span>
                Я принимаю <a href={catalog.terms.url} target="_blank" rel="noreferrer">условия оплаты</a>
              </span>
            </label>
            {message && <p className="payment-message">{message}</p>}
            <a className="support-link" href={catalog.supportUrl} target="_blank" rel="noreferrer">
              Поддержка по платежам
            </a>
          </>
        )}
      </main>
    </div>
  );
}
