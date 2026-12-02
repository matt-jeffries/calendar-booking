import { env } from "cloudflare:workers";
import type { BookingRow } from "./booking-server";
import { enforceIdentifierRateLimit } from "./http-security";

function escapeHtml(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function dateLabel(startLocal: string) {
  return new Intl.DateTimeFormat("en-GB", {
    // The stored value is already a UK wall-clock time; UTC prevents a second DST conversion while formatting it.
    timeZone: "UTC",
    weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(`${startLocal}Z`));
}

function withAction(url: string, action: "reschedule" | "cancel") {
  return `${url}${url.includes("?") ? "&" : "?"}action=${action}`;
}

function button(href: string, label: string, primary: boolean) {
  const style = primary
    ? "background:#111;color:#fff;border:1px solid #111"
    : "background:#fff;color:#111;border:1px solid #c9c9c9";
  return `<a href="${escapeHtml(href)}" style="${style};display:inline-block;padding:10px 18px;border-radius:999px;font-weight:600;text-decoration:none;margin:0 8px 8px 0">${escapeHtml(label)}</a>`;
}

function emailShell(body: string) {
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#111;max-width:560px">${body}</div>`;
}

async function sendOwnerEmail(subject: string, html: string) {
  const notificationSender = env.NOTIFICATION_FROM?.trim();
  const notificationRecipient = env.NOTIFICATION_TO?.trim();
  if (!env.RESEND_API_KEY || !notificationSender || !notificationRecipient) return false;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ from: notificationSender, to: [notificationRecipient], subject, html: emailShell(html) }),
  });
  if (!response.ok) throw new Error(`Booking notification failed (${response.status}): ${(await response.text()).slice(0, 300)}`);
  return true;
}

function bookingDetails(booking: BookingRow) {
  const context = booking.context ? `<p><strong>Context</strong><br>${escapeHtml(booking.context).replaceAll("\n", "<br>")}</p>` : "";
  const video = booking.meeting_url ? `<br><a href="${escapeHtml(booking.meeting_url)}">Join the video call</a>` : "";
  return `<p><strong>When</strong><br>${escapeHtml(dateLabel(booking.start_local))} UK time (${booking.duration_minutes} minutes)${video}</p>${context}`;
}

/** Sent to the owner when someone books. It is already in the calendar; the buttons let the owner move or cancel it. */
export async function sendNewBookingNotification(booking: BookingRow, ownerUrl: string) {
  const needsAttention = booking.integration_status !== "connected";
  const attention = needsAttention ? "<p><strong>Action needed:</strong> the time is reserved, but the calendar invitation could not be confirmed automatically. Check the calendars and contact the attendee if needed.</p>" : "";
  const html = `<h2 style="margin:0 0 12px">New meeting booked</h2>${attention}`
    + `<p><strong>${escapeHtml(booking.name)}</strong> (${escapeHtml(booking.email)}) has booked a call with you. It’s already in your calendar.</p>`
    + bookingDetails(booking)
    + `<p style="margin:20px 0 4px">${button(withAction(ownerUrl, "reschedule"), "Pick a different time", true)}${button(withAction(ownerUrl, "cancel"), "Cancel meeting", false)}</p>`
    + `<p style="color:#666;font-size:13px">If you change it, ${escapeHtml(booking.name)} gets an updated calendar invitation automatically.</p>`;
  return sendOwnerEmail(`${needsAttention ? "Action needed — " : ""}New booking: ${booking.name} — ${dateLabel(booking.start_local)}`, html);
}

/** Sent to the owner when the attendee moves or cancels the meeting themselves. */
export async function sendAttendeeChangeNotification(booking: BookingRow, change: { action: "rescheduled" | "cancelled"; previousStartLocal: string }, ownerUrl: string) {
  if (change.action === "cancelled") {
    const html = `<h2 style="margin:0 0 12px">Meeting cancelled</h2>`
      + `<p><strong>${escapeHtml(booking.name)}</strong> (${escapeHtml(booking.email)}) cancelled the meeting on ${escapeHtml(dateLabel(change.previousStartLocal))} UK time. It has been removed from your calendar.</p>`;
    return sendOwnerEmail(`Cancelled: ${booking.name} — ${dateLabel(change.previousStartLocal)}`, html);
  }
  const html = `<h2 style="margin:0 0 12px">Meeting moved</h2>`
    + `<p><strong>${escapeHtml(booking.name)}</strong> (${escapeHtml(booking.email)}) moved your meeting from ${escapeHtml(dateLabel(change.previousStartLocal))}. Your calendar has been updated.</p>`
    + bookingDetails(booking)
    + `<p style="margin:20px 0 4px">${button(withAction(ownerUrl, "reschedule"), "Pick a different time", true)}${button(withAction(ownerUrl, "cancel"), "Cancel meeting", false)}</p>`;
  return sendOwnerEmail(`Moved: ${booking.name} — now ${dateLabel(booking.start_local)}`, html);
}

// Sent when a calendar connection stops working (for example an expired Google sign-in),
// so the owner hears about it before visitors give up. At most one email every six hours.
export async function sendCalendarConnectionAlert(provider: string, detail: string) {
  if (!env.RESEND_API_KEY || !env.NOTIFICATION_FROM?.trim() || !env.NOTIFICATION_TO?.trim()) return false;
  if (await enforceIdentifierRateLimit("calendar-alert", provider, 1, 6 * 60 * 60)) return false;
  const providerName = provider === "google" ? "Google Calendar" : provider;
  return sendOwnerEmail(`Action needed — your booking page can't reach ${providerName}`,
    `<h2 style="margin:0 0 12px">Your booking page is not showing any times</h2><p>The connection to ${escapeHtml(providerName)} has stopped working, so visitors can't book a call.</p><p><strong>Detail</strong><br>${escapeHtml(detail)}</p><p>To fix it, open <code>/api/integrations/${escapeHtml(provider)}/connect</code> on your booking site, enter your setup key and sign in again.</p>`);
}
