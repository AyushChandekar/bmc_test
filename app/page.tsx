"use client";

import { FormEvent, useEffect, useState } from "react";
import { load } from "@cashfreepayments/cashfree-js";
import { COFFEE_PRICE_INR, MAX_COFFEE_QUANTITY } from "./support-config";
const QUANTITY_PRESETS = [1, 3, 5, 10];

type Supporter = {
  id: string;
  supporter_name: string;
  message: string | null;
  coffees_count: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSupporter(value: unknown): value is Supporter {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.supporter_name === "string" &&
    (typeof value.message === "string" || value.message === null) &&
    typeof value.coffees_count === "number"
  );
}

export default function Home() {
  const [coffees, setCoffees] = useState(1);
  const [quantityInput, setQuantityInput] = useState("1");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [supporters, setSupporters] = useState<Supporter[]>([]);
  const [supporterError, setSupporterError] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    const orderId = new URLSearchParams(window.location.search).get("order_id");

    async function loadSupporters() {
      try {
        const response = await fetch("/api/supporters", { cache: "no-store" });
        const data: unknown = await response.json();
        if (!response.ok) {
          throw new Error(
            isRecord(data) && typeof data.error === "string"
              ? data.error
              : "Could not load recent supporters."
          );
        }
        if (
          !isRecord(data) ||
          !Array.isArray(data.supporters) ||
          !data.supporters.every(isSupporter)
        ) {
          throw new Error("The supporter feed returned an invalid response.");
        }
        setSupporters(data.supporters);
        setSupporterError("");
      } catch (error) {
        setSupporterError(
          error instanceof Error ? error.message : "Could not load recent supporters."
        );
      }
    }

    async function verifyReturnedPayment() {
      if (!orderId) {
        await loadSupporters();
        return;
      }

      setStatus("Verifying your payment with Cashfree...");
      try {
        let confirmed = false;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const response = await fetch("/api/verify-order", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ orderId }),
          });
          const data: unknown = await response.json();

          if (!response.ok) {
            throw new Error(
              isRecord(data) && typeof data.error === "string"
                ? data.error
                : "Could not verify the payment."
            );
          }
          if (!isRecord(data) || typeof data.confirmed !== "boolean") {
            throw new Error("Cashfree returned an invalid payment status.");
          }
          if (data.confirmed) {
            confirmed = true;
            break;
          }
          if (attempt < 4) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
          }
        }

        setStatus(
          confirmed
            ? "Payment confirmed. Thanks for your support!"
            : "Cashfree has not confirmed this payment yet. It will appear here once confirmed."
        );
        await loadSupporters();
      } catch (error) {
        setStatus(
          error instanceof Error ? error.message : "Could not verify the payment."
        );
        await loadSupporters();
      } finally {
        window.history.replaceState({}, "", window.location.pathname);
      }
    }

    void verifyReturnedPayment();
    const refreshTimer = window.setInterval(() => {
      void loadSupporters();
    }, 30_000);

    return () => window.clearInterval(refreshTimer);
  }, []);

  async function shareProfile() {
    setSharing(true);
    try {
      if (navigator.share) {
        await navigator.share({
          title: "Support Ayush Chandekar",
          url: window.location.href,
        });
      } else {
        await navigator.clipboard.writeText(window.location.href);
        setStatus("Profile link copied to clipboard.");
      }
    } catch (error) {
      if (error instanceof Error && error.name !== "AbortError") {
        setStatus("Could not share the profile link. Please copy it from your browser.");
      }
    } finally {
      setSharing(false);
    }
  }

  async function submitSupport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quantity = Number(quantityInput);
    if (
      !Number.isInteger(quantity) ||
      quantity < 1 ||
      quantity > MAX_COFFEE_QUANTITY
    ) {
      setStatus(`Choose a quantity between 1 and ${MAX_COFFEE_QUANTITY}.`);
      return;
    }

    setSubmitting(true);
    setStatus("");

    try {
      const response = await fetch("/api/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          supporterName: name,
          message,
          isPrivate,
          coffeesCount: quantity,
          customerEmail: email,
          customerPhone: phone,
        }),
      });
      const data: unknown = await response.json();

      if (!response.ok) {
        throw new Error(
          isRecord(data) && typeof data.error === "string"
            ? data.error
            : "Unable to start checkout."
        );
      }

      if (
        !isRecord(data) ||
        typeof data.paymentSessionId !== "string" ||
        (data.environment !== "sandbox" && data.environment !== "production")
      ) {
        throw new Error("The payment service returned an invalid checkout response.");
      }

      const cashfree = await load({ mode: data.environment });
      if (!cashfree) throw new Error("Payment checkout could not load.");

      await cashfree.checkout({
        paymentSessionId: data.paymentSessionId,
        redirectTarget: "_self",
      });
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="site-shell">
      <div className="cover" aria-hidden="true" />
      <header className="profile-header">
        <div className="profile-avatar" aria-label="Ayush Chandekar">
          AC
        </div>
        <div className="profile-title">
          <span className="profile-kicker">Creator page</span>
          <h1>Ayush Chandekar</h1>
        </div>
        <button
          className="share-button"
          type="button"
          onClick={shareProfile}
          disabled={sharing}
        >
          <span aria-hidden="true">↗</span> {sharing ? "Sharing..." : "Share"}
        </button>
      </header>

      <div className="content-grid">
        <section className="support-card" aria-labelledby="support-heading">
          <div className="card-heading">
            <div>
              <p className="eyebrow">One-time support</p>
              <h2 id="support-heading">Buy Ayush a coffee</h2>
            </div>
            <span className="coffee-badge" aria-hidden="true">☕</span>
          </div>

          <form onSubmit={submitSupport}>
            <fieldset>
              <legend>Choose an amount</legend>
              <div className="quantity-options">
                {QUANTITY_PRESETS.map((count) => (
                  <button
                    type="button"
                    className={coffees === count ? "quantity-option selected" : "quantity-option"}
                    onClick={() => {
                      setCoffees(count);
                      setQuantityInput(String(count));
                    }}
                    key={count}
                    aria-pressed={coffees === count}
                  >
                    <span>{count} ☕</span>
                  </button>
                ))}
              </div>
              <label className="quantity-input">
                <span>Or enter a quantity</span>
                <input
                  type="number"
                  min="1"
                  max={MAX_COFFEE_QUANTITY}
                  step="1"
                  value={quantityInput}
                  onChange={(event) => {
                    const value = event.target.value;
                    setQuantityInput(value);
                    const quantity = Number(value);
                    if (
                      Number.isInteger(quantity) &&
                      quantity >= 1 &&
                      quantity <= MAX_COFFEE_QUANTITY
                    ) {
                      setCoffees(quantity);
                    }
                  }}
                  required
                />
              </label>
              <p className="amount-summary">
                {coffees} coffee{coffees === 1 ? "" : "s"} · ₹
                {(coffees * COFFEE_PRICE_INR).toLocaleString("en-IN")}
              </p>
            </fieldset>

            <label className="form-field">
              Name or social handle <span>optional</span>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
                placeholder="Name or @yoursocial"
              />
            </label>

            <label className="form-field">
              Leave a message <span>optional</span>
              <textarea
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                maxLength={280}
                rows={3}
                placeholder="Say something nice..."
              />
            </label>

            <label className="private-toggle">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(event) => setIsPrivate(event.target.checked)}
              />
              <span>Show my message anonymously</span>
            </label>

            <details className="receipt-details" open>
              <summary>Payment receipt details</summary>
              <p>Cashfree needs these details to process your payment.</p>
              <div className="receipt-fields">
                <label className="form-field">
                  Email
                  <input
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email"
                    required
                    placeholder="you@example.com"
                  />
                </label>
                <label className="form-field">
                  Phone
                  <input
                    type="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    autoComplete="tel"
                    pattern="[0-9]{10}"
                    required
                    placeholder="10-digit number"
                  />
                </label>
              </div>
            </details>

            {status && <p className="status" role="status">{status}</p>}

            <button className="pay-button" type="submit" disabled={submitting}>
              {submitting
                ? "Preparing checkout..."
                : `Support ₹${(coffees * COFFEE_PRICE_INR).toLocaleString("en-IN")}`}
            </button>
            <p className="secure-note">Secure checkout powered by Cashfree</p>
          </form>
        </section>

        <div className="profile-sections">
          <section className="about-card" aria-labelledby="about-heading">
            <div className="section-heading">
              <p className="eyebrow">A little about me</p>
              <h2 id="about-heading">About Ayush Chandekar</h2>
            </div>
            <div className="bio">
              <p>
                Hey, I’m Ayush - a Software Engineering student who loves building
                things from scratch and understanding how systems work under the hood.
              </p>
              <p>I spend most of my time:</p>
              <ul>
                <li>🌐 Building web projects using different frameworks</li>
                <li>🧠 Practicing Data Structures &amp; Algorithms</li>
                <li>⚙️ Exploring systems programming and performance</li>
                <li>🚀 Working on practical projects to develop real-world skills</li>
              </ul>
              <p>
                I believe in learning by building, not just watching tutorials. Every
                project I create is part of my journey to becoming a strong problem
                solver and software engineer. I learn from my mistakes and constantly
                challenge myself to dive deeper into technology.
              </p>
              <p>If you enjoy:</p>
              <ul>
                <li>Watching someone grow publicly</li>
                <li>Open-source experiments</li>
                <li>Clean, beginner-friendly projects</li>
                <li>Following a tech learning journey</li>
              </ul>
              <p>You’re in the right place 💛</p>
              <p>Your support helps me:</p>
              <ul>
                <li>Spend more time building and learning</li>
                <li>Invest in better learning resources</li>
                <li>Contribute more to open source</li>
              </ul>
              <p>Thanks for being part of my journey! 🚀</p>
            </div>
            <a
              className="social-link"
              href="https://www.youtube.com/@ayushchandekar"
              target="_blank"
              rel="noreferrer"
            >
              <span className="youtube-mark" aria-hidden="true">▶</span>
              Find me on YouTube <span aria-hidden="true">↗</span>
            </a>
          </section>

          <section className="supporters-card" aria-labelledby="supporters-heading">
            <div className="section-heading">
              <p className="eyebrow">Community</p>
              <h2 id="supporters-heading">Recent supporters</h2>
            </div>
            {supporters.length > 0 ? (
              <div className="supporter-list">
                {supporters.map((supporter) => (
                  <article key={supporter.id}>
                    <div className="supporter-avatar">
                      {supporter.supporter_name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <strong>{supporter.supporter_name}</strong>
                      {supporter.message && <p>{supporter.message}</p>}
                      <small>
                        {supporter.coffees_count} coffee
                        {supporter.coffees_count === 1 ? "" : "s"}
                      </small>
                    </div>
                  </article>
                ))}
              </div>
            ) : supporterError ? (
              <p className="empty-supporters" role="status">{supporterError}</p>
            ) : (
              <p className="empty-supporters">
                Be the first to support Ayush Chandekar.
              </p>
            )}
          </section>
        </div>
      </div>

      <footer className="site-footer">
        <span>₹ INR</span>
        <span>English</span>
        <span>Payments securely handled by Cashfree</span>
      </footer>
    </main>
  );
}
