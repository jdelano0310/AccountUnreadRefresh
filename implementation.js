"use strict";

// Account Unread Refresh
//
// Problem: in Unified Folders mode each account's Inbox is shown under
// "Unified Inbox", not under the account's own row. When the Inbox's unread
// count changes, Thunderbird updates the Inbox row and its parents in the
// tree -- but the account row lower down is not one of those parents, so it
// keeps its old "has unread" state until it is expanded/collapsed.
//
// Fix: listen for unread/new-mail changes on any folder and re-run the
// update on every row that shows that folder's account (its root folder).

var { ExtensionCommon } = ChromeUtils.importESModule(
  "resource://gre/modules/ExtensionCommon.sys.mjs"
);
var { MailServices } = ChromeUtils.importESModule(
  "resource:///modules/MailServices.sys.mjs"
);
var { setTimeout, clearTimeout } = ChromeUtils.importESModule(
  "resource://gre/modules/Timer.sys.mjs"
);

const LOG = "[Account Unread Refresh]";
const WATCHED = new Set(["TotalUnreadMessages", "BiffState", "NewMessages"]);
const DELAY_MS = 300; // let Thunderbird finish its own update first

// Every about:3pane document currently open (one per mail tab, per window).
function* folderPaneDocs() {
  for (const win of Services.wm.getEnumerator("mail:3pane")) {
    const tabs = win.gTabmail?.tabInfo ?? [];
    for (const tab of tabs) {
      const inner = tab.chromeBrowser?.contentWindow;
      if (inner?.location?.href?.startsWith("about:3pane")) {
        yield inner.document;
      }
    }
  }
}

function rowUri(row) {
  return row.uri ?? row.dataset?.uri ?? row.getAttribute("uri") ?? null;
}

// Re-evaluate one row the same way expanding/collapsing it would.
let reportedFallback = false;
function refreshRow(row, folder) {
  if (typeof row.updateUnreadMessageCount === "function") {
    row.updateUnreadMessageCount();
    if (typeof row.updateNewMessages === "function") row.updateNewMessages();
    return;
  }

  // Fallback if Thunderbird renamed the method: work the state out ourselves.
  if (!reportedFallback) {
    reportedFallback = true;
    console.warn(`${LOG} row.updateUnreadMessageCount() not found; using fallback`);
  }
  const collapsed = row.classList.contains("collapsed");
  const unread = folder.getNumUnread(collapsed); // deep count when collapsed
  if ("unreadCount" in row) {
    row.unreadCount = unread;
  } else {
    row.classList.toggle("unread", unread > 0);
  }
}

// Refresh the rows for the given root folders (or all account roots if null).
function refreshRoots(roots) {
  const uris = roots ? new Map(roots.map(f => [f.URI, f])) : null;
  let count = 0;
  for (const doc of folderPaneDocs()) {
    const tree = doc.getElementById("folderTree");
    if (!tree) continue;
    for (const row of tree.querySelectorAll("li")) {
      const uri = rowUri(row);
      if (!uri) continue;
      let folder = uris?.get(uri);
      if (!folder && !uris) {
        try {
          folder = MailServices.folderLookup.getFolderForURL(uri);
        } catch {}
        if (!folder?.isServer) folder = null;
      }
      if (!folder) continue;
      try {
        refreshRow(row, folder);
        count++;
      } catch (e) {
        console.error(`${LOG} could not refresh row ${uri}`, e);
      }
    }
  }
  return count;
}

this.unreadRefresh = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    let listener = null;
    let timer = null;
    const pending = new Map(); // root URI -> root folder

    function flush() {
      timer = null;
      const roots = [...pending.values()];
      pending.clear();
      refreshRoots(roots);
    }

    function stop() {
      if (listener) {
        MailServices.mailSession.RemoveFolderListener(listener);
        listener = null;
      }
      if (timer) clearTimeout(timer);
      timer = null;
      pending.clear();
    }

    context.callOnClose({ close: stop });

    return {
      unreadRefresh: {
        async start() {
          if (listener) return;
          listener = {
            QueryInterface: ChromeUtils.generateQI(["nsIFolderListener"]),
            onFolderIntPropertyChanged(folder, property) {
              const name = property?.toString?.() ?? String(property);
              if (!WATCHED.has(name)) return;
              const root = folder?.rootFolder;
              if (!root) return;
              pending.set(root.URI, root);
              if (!timer) timer = setTimeout(flush, DELAY_MS);
            },
            onFolderBoolPropertyChanged(folder, property) {
              this.onFolderIntPropertyChanged(folder, property);
            },
          };
          MailServices.mailSession.AddFolderListener(
            listener,
            Ci.nsIFolderListener.intPropertyChanged |
              Ci.nsIFolderListener.boolPropertyChanged
          );
          // Fix anything already stale from before the add-on loaded.
          setTimeout(() => refreshRoots(null), 2000);
          console.log(`${LOG} watching folder unread changes`);
        },

        async refreshAll() {
          return refreshRoots(null);
        },
      },
    };
  }
};
