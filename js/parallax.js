/* 页面滚动时，装饰贴图轻微视差移动。开启「减少动态效果」时保持静止。 */
(function () {
  "use strict";
  var root = document.getElementById("parallax");
  if (!root) return;
  var stickers = Array.prototype.slice.call(root.querySelectorAll(".sticker"));
  if (!stickers.length) return;
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
  var ticking = false;
  var lastY = 0;

  function apply(y) {
    stickers.forEach(function (node) {
      var depth = Number(node.getAttribute("data-depth") || "0.08");
      var shift = -y * depth;
      if (shift < -140) shift = -140;
      if (shift > 140) shift = 140;
      node.style.setProperty("--py", shift.toFixed(1) + "px");
    });
  }

  function onScroll() {
    lastY = window.scrollY || window.pageYOffset || 0;
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(function () {
      ticking = false;
      apply(lastY);
    });
  }

  function syncMotion() {
    if (reduce.matches) {
      root.classList.add("is-still");
      stickers.forEach(function (node) { node.style.setProperty("--py", "0px"); });
      window.removeEventListener("scroll", onScroll);
    } else {
      root.classList.remove("is-still");
      window.addEventListener("scroll", onScroll, { passive: true });
      onScroll();
    }
  }

  if (typeof reduce.addEventListener === "function") reduce.addEventListener("change", syncMotion);
  else if (typeof reduce.addListener === "function") reduce.addListener(syncMotion);
  syncMotion();
})();
