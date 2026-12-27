// The ad and tracker hosts that "Block ads and trackers" refuses in the tunnel. A host counts with
// everything under it. Written for this app: the known public lists (Peter Lowe, EasyList) have
// licences that a sold app can't meet. Bot checks, sign-ins and payment hosts are left out on
// purpose: a site must keep working.
// ponytail: only the big networks; add hosts here when a common one is missing.
"use strict";

const TRACKERS = new Set(
  `
  doubleclick.net googlesyndication.com googleadservices.com googletagservices.com google-analytics.com
  googletagmanager.com adservice.google.com amazon-adsystem.com bat.bing.com clarity.ms analytics.tiktok.com
  ads.linkedin.com snap.licdn.com ads-twitter.com analytics.twitter.com ct.pinterest.com tr.snapchat.com
  adnxs.com adsrvr.org criteo.com criteo.net taboola.com outbrain.com rubiconproject.com pubmatic.com openx.net
  casalemedia.com indexww.com smartadserver.com 3lift.com sharethrough.com media.net adform.net bidswitch.net
  contextweb.com gumgum.com sovrn.com lijit.com teads.tv yieldmo.com adroll.com zedo.com revcontent.com mgid.com
  popads.net propellerads.com exoclick.com exosrv.com juicyads.com trafficjunky.net adcolony.com applovin.com
  moatads.com doubleverify.com adsafeprotected.com scorecardresearch.com quantserve.com quantcount.com
  hotjar.com mouseflow.com fullstory.com crazyegg.com api.segment.io cdn.segment.com api.mixpanel.com cdn.mxpnl.com
  api.amplitude.com cdn.amplitude.com chartbeat.com chartbeat.net nr-data.net js-agent.newrelic.com
  mc.yandex.ru an.yandex.ru bluekai.com krxd.net demdex.net everesttech.net 2o7.net omtrdc.net rlcdn.com agkn.com
  crwdcntrl.net tapad.com mathtag.com turn.com exelator.com id5-sync.com
  `.trim().split(/\s+/)
);

/** Is this host, or a domain it belongs to, on the list? */
function isTracker(host) {
  const parts = String(host).toLowerCase().replace(/\.$/, "").split(".");
  return parts.some((_, i) => TRACKERS.has(parts.slice(i).join(".")));
}

module.exports = { isTracker };
