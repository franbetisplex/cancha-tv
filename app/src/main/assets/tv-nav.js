(function () {
  if (window.__tvNavReady) return;
  window.__tvNavReady = true;

  var NATIVE =
    'a[href], button, input, select, textarea, [onclick], [tabindex]:not([tabindex="-1"]), [role="button"]';
  var RING = "tv-focus-ring";
  var SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, HEAD: 1, META: 1, LINK: 1 };
  var PLAYER_HINT =
    /(embed|player|stream|m3u8|live|watch|reproductor|canal|channel|partido|ens*vivo|iframe_api|video)/i;
  var current = null;
  var cache = null;

  function hasBox(element) {
    if (!element || element.disabled) return false;
    var rect = element.getBoundingClientRect();
    return rect.width > 4 && rect.height > 4;
  }

  function isClickable(element) {
    try {
      return window.getComputedStyle(element).cursor === "pointer";
    } catch (error) {
      return false;
    }
  }

  function collect() {
    var found = [];
    var natives = document.querySelectorAll(NATIVE);
    var i;

    for (i = 0; i < natives.length; i += 1) {
      if (hasBox(natives[i])) found.push(natives[i]);
    }

    var all = document.body ? document.body.getElementsByTagName("*") : [];
    for (i = 0; i < all.length; i += 1) {
      var node = all[i];
      if (SKIP[node.tagName]) continue;
      if (found.indexOf(node) !== -1) continue;
      if (!hasBox(node)) continue;
      if (!isClickable(node)) continue;
      if (node.querySelector(NATIVE)) continue;

      var ancestor = node.parentElement;
      var nested = false;
      while (ancestor && ancestor !== document.body) {
        if (found.indexOf(ancestor) !== -1) {
          nested = true;
          break;
        }
        ancestor = ancestor.parentElement;
      }
      if (!nested) found.push(node);
    }

    found = found.filter(function (element) {
      return !found.some(function (other) {
        return other !== element && element.contains(other);
      });
    });

    found.sort(function (a, b) {
      var ra = a.getBoundingClientRect();
      var rb = b.getBoundingClientRect();
      if (Math.abs(ra.top - rb.top) > 6) return ra.top - rb.top;
      return ra.left - rb.left;
    });

    return found;
  }

  function candidates() {
    var now = Date.now();
    var stale =
      cache &&
      now - cache.time <= 350 &&
      cache.list.some(function (element) {
        return !document.contains(element);
      });
    if (!cache || now - cache.time > 350 || stale) {
      cache = { time: now, list: collect() };
    }
    return cache.list;
  }

  function centerOf(element) {
    var rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function keepInView(element) {
    var rect = element.getBoundingClientRect();
    var height = window.innerHeight;
    var width = window.innerWidth;
    var top = height * 0.16;
    var bottom = height * 0.78;
    var moveY = 0;
    if (rect.top < top) {
      moveY = rect.top - top;
    } else if (rect.bottom > bottom) {
      moveY = rect.bottom - bottom;
    }
    if (moveY !== 0) {
      window.scrollBy({ top: moveY, behavior: "smooth" });
    }
    if (rect.left < 24 || rect.right > width - 24) {
      var moveX = rect.left < 24 ? rect.left - 24 : rect.right - (width - 24);
      window.scrollBy({ left: moveX, behavior: "smooth" });
    }
  }

  function focusElement(element) {
    if (!element) return;
    if (current && current !== element) {
      current.classList.remove(RING);
    }
    current = element;
    element.classList.add(RING);
    if (typeof element.focus === "function") {
      element.focus({ preventScroll: true });
    }
    keepInView(element);
  }

  function scrollPage(direction) {
    var vertical = window.innerHeight * 0.7;
    var horizontal = window.innerWidth * 0.7;
    var top = direction === "up" ? -vertical : direction === "down" ? vertical : 0;
    var left = direction === "left" ? -horizontal : direction === "right" ? horizontal : 0;
    window.scrollBy({ top: top, left: left, behavior: "smooth" });
  }

  function move(direction) {
    var list = candidates();
    if (!list.length) {
      scrollPage(direction);
      return;
    }

    if (!current || !document.contains(current)) {
      focusElement(list[0]);
      return;
    }

    var origin = centerOf(current);
    var originRect = current.getBoundingClientRect();
    var vertical = direction === "up" || direction === "down";
    var best = null;
    var bestScore = Infinity;

    list.forEach(function (element) {
      if (element === current) return;
      var rect = element.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      var point = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      var dx = point.x - origin.x;
      var dy = point.y - origin.y;
      var primary = 0;
      var secondary = 0;

      if (direction === "left") {
        if (dx > -8) return;
        primary = -dx;
        secondary = Math.abs(dy);
      } else if (direction === "right") {
        if (dx < 8) return;
        primary = dx;
        secondary = Math.abs(dy);
      } else if (direction === "up") {
        if (dy > -8) return;
        primary = -dy;
        secondary = Math.abs(dx);
      } else {
        if (dy < 8) return;
        primary = dy;
        secondary = Math.abs(dx);
      }

      var score = primary + secondary * 2.4;

      // Misma columna al subir o bajar (misma fila al ir de lado): el foco no salta
      // a otra tarjeta aunque este un poco mas cerca.
      var overlap = vertical
        ? Math.min(rect.right, originRect.right) - Math.max(rect.left, originRect.left)
        : Math.min(rect.bottom, originRect.bottom) - Math.max(rect.top, originRect.top);
      if (overlap > 4) score -= 220;
      score += (point.x / window.innerWidth) * 6;

      if (score < bestScore) {
        bestScore = score;
        best = element;
      }
    });

    if (best) {
      focusElement(best);
    } else {
      scrollPage(direction);
    }
  }

  var playerStyle = null;
  var playerActive = false;
  var statusTimer = null;
  var STATUS_SELECTOR =
    '[class*="loading"],[class*="loader"],[class*="spinner"],[class*="buffer"],' +
    '[class*="skeleton"],[class*="preload"],[class*="cargando"],[role="progressbar"]';

  // Mientras carga el canal, el aviso de la web debe seguir viendose sobre el reproductor.
  function revealStatusOverlays() {
    var found = document.querySelectorAll(STATUS_SELECTOR);
    for (var i = 0; i < found.length; i += 1) {
      var node = found[i];
      if (node.classList.contains("tv-player-fill")) continue;
      if (!node.offsetWidth || !node.offsetHeight) continue;
      node.classList.remove("tv-player-hidden");
      node.classList.add("tv-player-status");
    }
  }

  function notifyPlayer(active) {
    try {
      if (window.tvPlayer && window.tvPlayer.setPlayerMode) {
        window.tvPlayer.setPlayerMode(!!active);
      }
    } catch (error) {}
  }

  function markClick() {
    try {
      if (window.tvPlayer && window.tvPlayer.markClick) {
        window.tvPlayer.markClick();
      }
    } catch (error) {}
  }

  function playerHint(node) {
    var tag = node.tagName;
    var text = "";
    try {
      text =
        node.getAttribute("src") ||
        node.getAttribute("data-src") ||
        node.getAttribute("data-lazy-src") ||
        "";
      if (!text && tag === "VIDEO") {
        var source = node.querySelector("source");
        text = (source && source.getAttribute("src")) || "";
      }
      if (!text && typeof node.className === "string") {
        text = node.className;
      }
    } catch (error) {
      text = "";
    }
    if (PLAYER_HINT.test(text)) return true;
    return tag === "IFRAME" && node.hasAttribute("allowfullscreen");
  }

  function findMedia() {
    var viewport = window.innerWidth * window.innerHeight;
    var videos = document.querySelectorAll("video");
    var best = null;
    var bestArea = viewport * 0.04;
    var i;
    var rect;
    var area;

    for (i = 0; i < videos.length; i += 1) {
      rect = videos[i].getBoundingClientRect();
      area = rect.width * rect.height;
      if (area < 40) continue;
      if (videos[i].paused && !playerHint(videos[i])) continue;
      if (area > bestArea) {
        best = videos[i];
        bestArea = area;
      }
    }
    if (best) return best;

    var frames = document.querySelectorAll("iframe");
    var hinted = null;
    var hintedArea = 0;
    best = null;
    bestArea = viewport * 0.3;
    for (i = 0; i < frames.length; i += 1) {
      rect = frames[i].getBoundingClientRect();
      area = rect.width * rect.height;
      if (area < 40) continue;
      if (playerHint(frames[i])) {
        if (area > viewport * 0.02 && area > hintedArea) {
          hinted = frames[i];
          hintedArea = area;
        }
        continue;
      }
      if (area > bestArea) {
        best = frames[i];
        bestArea = area;
      }
    }
    return hinted || best;
  }

  // Al salir del reproductor no puede quedar sonido de fondo.
  function stopAudio() {
    var media = document.querySelectorAll("video,audio");
    var i;
    for (i = 0; i < media.length; i += 1) {
      try {
        media[i].pause();
        media[i].muted = true;
        if (media[i].hasAttribute("src")) {
          media[i].removeAttribute("src");
          media[i].load();
        }
      } catch (error) {}
    }

    var frames = document.querySelectorAll("iframe");
    for (i = 0; i < frames.length; i += 1) {
      if (!playerHint(frames[i])) continue;
      try {
        if (!frames[i].getAttribute("data-tv-src")) {
          frames[i].setAttribute("data-tv-src", frames[i].getAttribute("src") || "");
        }
        frames[i].setAttribute("src", "about:blank");
      } catch (error) {}
    }
  }

  function restorePlayers() {
    var frames = document.querySelectorAll("iframe[data-tv-src]");
    for (var i = 0; i < frames.length; i += 1) {
      var original = frames[i].getAttribute("data-tv-src");
      if (original && frames[i].getAttribute("src") === "about:blank") {
        frames[i].setAttribute("src", original);
      }
    }
  }

  window.__tvStopAudio = stopAudio;

  function enterPlayerMode(media) {
    if (playerActive || !media || !document.head) return;
    playerActive = true;

    var path = [];
    var node = media;
    while (node && node !== document.body && node !== document.documentElement) {
      path.push(node);
      node = node.parentElement;
    }

    playerStyle = document.createElement("style");
    playerStyle.textContent =
      "html,body{overflow:hidden !important;background:#000 !important;}" +
      ".tv-player-hidden{display:none !important;}" +
      ".tv-player-fill{position:fixed !important;top:0 !important;left:0 !important;" +
      "width:100vw !important;height:100vh !important;max-width:none !important;max-height:none !important;" +
      "margin:0 !important;padding:0 !important;border:0 !important;border-radius:0 !important;" +
      "transform:none !important;background:#000 !important;z-index:2147483000 !important;" +
      "object-fit:contain !important;}" +
      ".tv-player-status{z-index:2147483500 !important;visibility:visible !important;}";
    document.head.appendChild(playerStyle);

    path.forEach(function (element) {
      element.classList.add("tv-player-fill");
      var parent = element.parentElement;
      if (!parent) return;
      var kids = parent.children;
      for (var k = 0; k < kids.length; k += 1) {
        var sibling = kids[k];
        if (sibling === element) continue;
        if (sibling.tagName === "SCRIPT" || sibling.tagName === "STYLE") continue;
        sibling.classList.add("tv-player-hidden");
      }
    });

    try {
      if (typeof media.focus === "function") media.focus();
    } catch (error) {}

    revealStatusOverlays();
    statusTimer = setInterval(revealStatusOverlays, 800);
    notifyPlayer(true);
  }

  function exitPlayerMode() {
    if (!playerActive) return;
    playerActive = false;
    stopAudio();

    var marked = document.querySelectorAll(".tv-player-fill, .tv-player-hidden");
    for (var i = 0; i < marked.length; i += 1) {
      marked[i].classList.remove("tv-player-fill");
      marked[i].classList.remove("tv-player-hidden");
    }
    if (statusTimer) {
      clearInterval(statusTimer);
      statusTimer = null;
    }
    var statuses = document.querySelectorAll(".tv-player-status");
    for (var s = 0; s < statuses.length; s += 1) {
      statuses[s].classList.remove("tv-player-status");
    }
    if (playerStyle && playerStyle.parentNode) {
      playerStyle.parentNode.removeChild(playerStyle);
    }
    playerStyle = null;
    cache = null;
    notifyPlayer(false);
  }

  function openPlayer(attempts) {
    if (playerActive) return;
    restorePlayers();
    var media = findMedia();
    if (media) {
      enterPlayerMode(media);
      return;
    }
    if (attempts > 0) {
      setTimeout(function () {
        openPlayer(attempts - 1);
      }, 500);
    }
  }

  window.__tvExitPlayer = function () {
    exitPlayerMode();
  };

  window.__tvOpenPlayer = function () {
    openPlayer(24);
  };

  // Los canales que abren el reproductor en una ventana nueva lo hacen en la misma vista,
  // asi el jugador ocupa la pantalla en lugar de no ocurrir nada.
  try {
    window.open = function (target) {
      if (typeof target === "string" && target) {
        window.location.href = target;
      }
      return null;
    };
  } catch (error) {}

  function activate() {
    var target = current || document.activeElement;
    if (!target || target === document.body) {
      move("down");
      return;
    }
    target.click();
    cache = null;
    markClick();
    openPlayer(24);
  }

  window.__tvNav = function (command) {
    if (command === "enter") {
      activate();
      return;
    }
    move(command);
  };

  var style = document.createElement("style");
  style.id = "tv-forge-style";
  style.textContent = ".tv-focus-ring{outline:3px solid #ffffff !important;outline-offset:3px !important;border-radius:6px !important;}\n/* TV Forge: formato Android TV */\nhtml{overscroll-behavior:none !important;}\nbody{cursor:default !important;overflow-x:hidden !important;\n-webkit-user-select:none !important;user-select:none !important;\n-webkit-tap-highlight-color:transparent !important;}\n::-webkit-scrollbar{width:0 !important;height:0 !important;}\n::-webkit-scrollbar-thumb{background:transparent !important;}\nbutton,[role=button],input,select,textarea{min-height:44px !important;}\nimg,video{max-width:100% !important;}\nmain,section,[class*=container],[class*=wrapper],[class*=max-w]{max-width:none !important;}\nmain,[class*=container],[class*=wrapper]{width:100% !important;}\nbody{background-color:#080d17!important;overscroll-behavior:none;padding:30px!important;color:#fff!important}header,footer,nav[aria-label='Pages'],[data-seo-source='builder'],.video-overlay{display:none!important}::-webkit-scrollbar{width:0}*:focus{outline:4px solid #C8FF3D!important;outline-offset:4px;transform:scale(1.02);transition:0.2s}.p-button{padding:25px 50px!important;font-size:1.4rem!important;border-radius:12px!important}.video-container{aspect-ratio:16/9!important;width:100%!important}";
  function applyStyle() {
    if (!document.head) {
      setTimeout(applyStyle, 50);
      return;
    }
    if (document.getElementById("tv-forge-style")) return;
    document.head.appendChild(style);
  }

  applyStyle();

  var tvExtra = document.createElement("style");
  tvExtra.textContent = "button,[role=button]{min-height:56px !important;}[class*=card],li,article{scroll-margin:32px !important;}.tv-hidden-top{display:none !important;}.tv-signal-list{display:flex !important;flex-direction:column !important;width:100% !important;gap:12px !important;}.tv-signal-list>*{width:100% !important;flex:0 0 auto !important;}";
  document.head.appendChild(tvExtra);

  function focusFirst() {
    if (!current) move("down");
  }

  // En la lista de canales el buscador y la cabecera sobran: la lista ocupa la pantalla.
  var CLEAN_TEXTS = ["elige un canal de la lista", "lista m3u", "canales deportivos"];

  function hideTopBox(element, levels) {
    var box = element;
    for (var i = 0; i < levels; i += 1) {
      var parent = box.parentElement;
      if (!parent || parent === document.body) break;
      if (parent.getBoundingClientRect().height > window.innerHeight * 0.5) break;
      box = parent;
    }
    box.classList.add("tv-hidden-top");
  }

  function cleanTop() {
    var inputs = document.querySelectorAll("input[placeholder]");
    var i;
    for (i = 0; i < inputs.length; i += 1) {
      var placeholder = String(inputs[i].getAttribute("placeholder") || "").toLowerCase();
      if (placeholder.indexOf("buscar canal") === -1) continue;
      hideTopBox(inputs[i], 2);
    }

    var nodes = document.querySelectorAll("h1,h2,h3,h4,p,span,div,button");
    for (i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      if (node.classList.contains("tv-hidden-top")) continue;
      if (node.children.length > 2) continue;
      var text = String(node.textContent || "").trim().toLowerCase();
      if (!text || text.length > 60) continue;
      var match = /^\d+\s+canales$/.test(text);
      for (var k = 0; k < CLEAN_TEXTS.length && !match; k += 1) {
        if (text.indexOf(CLEAN_TEXTS[k]) !== -1) match = true;
      }
      if (!match) continue;
      hideTopBox(node, text.indexOf("elige un canal") === -1 ? 1 : 2);
    }
  }
  function stackSignals() {
    var groups = document.querySelectorAll("div,section,li");
    for (var i = 0; i < groups.length; i += 1) {
      var group = groups[i];
      if (group.children.length < 2 || group.children.length > 5) continue;
      if (group.classList.contains("tv-signal-list")) continue;
      if (group.closest && group.closest("nav,header,[role=tablist]")) continue;

      var focusables = 0;
      for (var c = 0; c < group.children.length; c += 1) {
        var child = group.children[c];
        if (child.matches && child.matches(NATIVE)) focusables += 1;
      }
      if (focusables < 2 || focusables !== group.children.length) continue;

      var card = group.parentElement;
      var insideMatch = false;
      for (var up = 0; up < 4 && card; up += 1) {
        var text = String(card.textContent || "");
        if (text.indexOf(" vs ") !== -1 || text.indexOf(" VS ") !== -1) {
          insideMatch = true;
          break;
        }
        card = card.parentElement;
      }
      if (!insideMatch) continue;

      group.classList.add("tv-signal-list");
    }
  }

  function applyTvAdaptation() {
    try {
(function(){document.body.classList.add('tv-mode');document.addEventListener('keydown',function(e){if(e.keyCode===13){const active=document.activeElement;if(active){active.click();e.preventDefault();}}});const style=document.createElement('style');style.textContent='.grid-container{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:30px;padding:20px}.channel-item{display:block!important;width:100%!important}.video-container{position:relative!important;width:100%!important;height:auto!important}';document.head.appendChild(style);})();
    } catch (error) {}
  }

  var started = false;
  var cleanTimer = null;

  function scheduleClean() {
    if (cleanTimer) return;
    cleanTimer = setTimeout(function () {
      cleanTimer = null;
      cleanTop();
      stackSignals();
    }, 120);
  }

  function watchTop() {
    if (!document.body) {
      setTimeout(watchTop, 100);
      return;
    }
    cleanTop();
    stackSignals();
    try {
      new MutationObserver(scheduleClean).observe(document.body, {
        childList: true,
        subtree: true,
      });
    } catch (error) {}
    setInterval(scheduleClean, 1200);
  }

  function startTv() {
    if (started) return;
    started = true;
    setTimeout(focusFirst, 300);
    setTimeout(focusFirst, 1200);
    setTimeout(applyTvAdaptation, 700);
    setTimeout(scheduleClean, 800);
  }

  // El contenido puede aparecer antes que el evento load: se limpia desde ya.
  watchTop();

  if (document.readyState === "complete") {
    startTv();
  } else {
    window.addEventListener("load", startTv);
    setTimeout(startTv, 2500);
  }
})();
