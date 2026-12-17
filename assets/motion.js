// Calm, Apple-like reveal for product, category and article pages.
// Only opacity + transform; content stays visible if JS/CSS fails or user prefers reduced motion.
(function () {
  function init() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!("IntersectionObserver" in window)) return;
    if (document.querySelector(".animate-on-scroll")) return; // main page has its own observer

    var selector = [
      ".hero-grid", ".bands", ".calc", ".order", ".text", ".help-links", ".related",
      ".cat-hero", ".cat-grid", ".blog-grid", ".cta-box",
      ".article > h1", ".article-meta", ".article-img", ".article > h2", ".article > p",
      ".article > ul", ".article > ol", ".article > table", ".article > .note",
      ".article .faq-list", ".article .cta-box", ".article-back"
    ].join(",");
    var all = Array.prototype.slice.call(document.querySelectorAll(selector));
    if (!all.length) return;
    // Never animate a node inside another animated node (avoids double fades).
    var items = all.filter(function (el) {
      return !all.some(function (other) { return other !== el && other.contains(el); });
    });
    if (!items.length) return;

    document.documentElement.classList.add("js-motion");
    items.forEach(function (el) { el.classList.add("motion-item"); });

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("in");
        io.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });

    items.forEach(function (el) { io.observe(el); });
    // Failsafe: if the observer misses something, nothing stays hidden.
    window.setTimeout(function () {
      items.forEach(function (el) { el.classList.add("in"); });
    }, 3500);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
