/**
 * Gmail → vsebezlepku-orders: trigger Allegro order sync when an Allegro "sold" e-mail arrives.
 *
 * Setup (in the Gmail account that receives Allegro e-mails):
 *  1. https://script.google.com → New project → paste this file.
 *  2. Project Settings → Script properties → add WEBHOOK_SECRET (same value as on Vercel).
 *  3. Run `setup` once (grants Gmail + UrlFetch permissions, creates a 5-minute trigger).
 *
 * The e-mail is only a trigger – the app fetches the order itself from the Allegro API,
 * so the e-mail content/language does not matter and repeated syncs are harmless.
 */

const SYNC_URL = "https://vsebezlepku-orders.vercel.app/api/allegro/orders/sync";
const DONE_LABEL = "vbl-allegro-synced";

// Allegro "you sold an item" subjects (PL / CZ / SK / HU / EN) + "buyer paid" to refresh status.
const QUERY =
  "from:allegro newer_than:2d -label:" + DONE_LABEL + " " +
  '(subject:"Sprzedałeś" OR subject:"Sprzedano" OR subject:"Prodali jste" OR subject:"Predali ste" ' +
  'OR subject:"Eladtál" OR subject:"You have sold" OR subject:"You sold" OR subject:"zapłacił" OR subject:"zaplatil")';

function checkAllegroOrderEmails() {
  const threads = GmailApp.search(QUERY, 0, 50);
  if (threads.length === 0) return;

  const secret = PropertiesService.getScriptProperties().getProperty("WEBHOOK_SECRET");
  const res = UrlFetchApp.fetch(SYNC_URL, {
    method: "post",
    headers: { "x-webhook-secret": secret },
    muteHttpExceptions: true,
  });
  console.log("Allegro sync: " + res.getResponseCode() + " " + res.getContentText());

  // Mark as processed only when the sync succeeded, otherwise retry on next run.
  if (res.getResponseCode() === 200) {
    const label = GmailApp.getUserLabelByName(DONE_LABEL) || GmailApp.createLabel(DONE_LABEL);
    label.addToThreads(threads);
  }
}

function setup() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === "checkAllegroOrderEmails")
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("checkAllegroOrderEmails").timeBased().everyMinutes(5).create();
  checkAllegroOrderEmails();
}
