/**
 * Server-only email delivery provider abstraction (Resend).
 * NEVER import this module into client components or expose RESEND_API_KEY.
 * Distinguishes provider acceptance (`ok: true, id`) from unconfigured / rejected sends.
 */

export type EmailSendResult =
  | { ok: true; id: string }
  | { ok: false; reason: "not_configured" | "provider_error"; error: string };

export function isEmailProviderConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function sendGroupInvitationEmail(params: {
  to: string;
  groupName: string;
  inviterName: string;
  inviteUrl: string;
  note?: string | null;
}): Promise<EmailSendResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();

  if (!apiKey || !from) {
    return {
      ok: false,
      reason: "not_configured",
      error: "Email provider is not configured (set RESEND_API_KEY and EMAIL_FROM).",
    };
  }

  const safeGroup = escapeHtml(params.groupName);
  const safeInviter = escapeHtml(params.inviterName);
  const safeNote = params.note ? escapeHtml(params.note) : null;
  const safeUrl = /^https?:\/\//i.test(params.inviteUrl) ? params.inviteUrl : "";
  if (!safeUrl) {
    return { ok: false, reason: "provider_error", error: "Invalid invitation URL." };
  }

  const subject = `${params.inviterName} invited you to join ${params.groupName} on Outsee`;
  const html = `
    <div style="font-family:system-ui,-apple-system,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#16211c;">
      <h2 style="margin:0 0 12px;font-size:20px;">You&apos;re invited to ${safeGroup}</h2>
      <p style="margin:0 0 12px;font-size:14px;line-height:1.5;">
        <strong>${safeInviter}</strong> invited you to join <strong>${safeGroup}</strong> on Outsee to plan outings, checklists, expenses, and chats together.
      </p>
      ${safeNote ? `<blockquote style="margin:0 0 16px;padding:10px 14px;border-left:3px solid #1f5c45;background:#f7f6f2;font-size:14px;">&ldquo;${safeNote}&rdquo;</blockquote>` : ""}
      <a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:11px 18px;background:#1f5c45;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">
        View invitation on Outsee
      </a>
      <p style="margin:18px 0 0;font-size:12px;color:#5a665f;">
        If you don&apos;t have an Outsee account yet, sign up with this email address to accept your invitation.
      </p>
    </div>
  `.trim();

  const text = `${params.inviterName} invited you to join ${params.groupName} on Outsee.${params.note ? `\n\n"${params.note}"` : ""}\n\nOpen Outsee to accept: ${safeUrl}`;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [params.to.trim()],
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return {
        ok: false,
        reason: "provider_error",
        error: `Email provider rejected request (HTTP ${res.status}).`,
      };
    }

    const data = (await res.json()) as { id?: string };
    if (!data.id) {
      return {
        ok: false,
        reason: "provider_error",
        error: "Email provider did not return a delivery ID.",
      };
    }
    return { ok: true, id: data.id };
  } catch (err) {
    return {
      ok: false,
      reason: "provider_error",
      error:
        err instanceof Error && err.name === "AbortError"
          ? "Email delivery request timed out."
          : "Could not reach email provider.",
    };
  }
}
