"use strict";

// All the real work happens in implementation.js (the Experiment), which
// listens to Thunderbird's own folder events. This file just switches it on
// and wires up the toolbar button as a manual fallback.

messenger.unreadRefresh.start();

messenger.browserAction.onClicked.addListener(async () => {
  const count = await messenger.unreadRefresh.refreshAll();
  console.log(`[Account Unread Refresh] manual refresh: ${count} account row(s) updated`);
});
