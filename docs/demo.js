// The "试着记一笔" demo: a tiny ledger that behaves like the app's 记一笔 and 明细.
(function () {
  // Lucide 0.460.0 (ISC), the same icons the app uses.
  var ICONS = {
    utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
    train: '<path d="M8 3.1V7a4 4 0 0 0 8 0V3.1"/><path d="m9 15-1-1"/><path d="m15 15 1-1"/><path d="M9 19c-2.8 0-5-2.2-5-5v-4a8 8 0 0 1 16 0v4c0 2.8-2.2 5-5 5Z"/><path d="m8 19-2 3"/><path d="m16 19 2 3"/>',
    bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
    house: '<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    gamepad: '<line x1="6" x2="10" y1="11" y2="11"/><line x1="8" x2="8" y1="9" y2="13"/><line x1="15" x2="15.01" y1="12" y2="12"/><line x1="18" x2="18.01" y1="10" y2="10"/><path d="M17.32 5H6.68a4 4 0 0 0-3.978 3.59c-.006.052-.01.101-.017.152C2.604 9.416 2 14.456 2 16a3 3 0 0 0 3 3c1 0 1.5-.5 2-1l1.414-1.414A2 2 0 0 1 9.828 16h4.344a2 2 0 0 1 1.414.586L17 18c.5.5 1 1 2 1a3 3 0 0 0 3-3c0-1.545-.604-6.584-.685-7.258-.007-.05-.011-.1-.017-.151A4 4 0 0 0 17.32 5z"/>',
    briefcase: '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
    gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
    trending: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
    coins: '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  };
  var CATS = {
    expense: [["餐饮", "utensils"], ["交通", "train"], ["购物", "bag"], ["居住", "house"], ["娱乐", "gamepad"]],
    income: [["工资", "briefcase"], ["奖金", "gift"], ["理财", "trending"], ["红包", "coins"], ["其他", "coins"]],
  };
  var BUDGET = 300000; // cents

  function icon(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + "</svg>";
  }
  function money(cents) {
    var s = (Math.abs(cents) / 100).toFixed(2).split(".");
    return (cents < 0 ? "-" : "") + s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + s[1];
  }

  var form = document.getElementById("demo-form");
  if (!form) return;
  var amount = document.getElementById("demo-amount");
  var note = document.getElementById("demo-note");
  var error = document.getElementById("demo-error");
  var catsEl = document.getElementById("demo-cats");
  var list = document.getElementById("demo-entries");
  var kindBtns = form.querySelectorAll(".seg button");

  var kind = "expense", cat = 0;
  var entries = [
    { kind: "expense", cat: "餐饮", icon: "utensils", note: "星巴克", cents: 3850 },
    { kind: "expense", cat: "交通", icon: "train", note: "地铁", cents: 1200 },
    { kind: "income", cat: "工资", icon: "briefcase", note: "12 月工资", cents: 1500000 },
    { kind: "expense", cat: "居住", icon: "house", note: "房租", cents: 250000 },
  ];

  function renderCats() {
    catsEl.innerHTML = "";
    CATS[kind].forEach(function (c, i) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "cat";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", i === cat ? "true" : "false");
      b.tabIndex = i === cat ? 0 : -1;
      b.innerHTML = '<span class="badge">' + icon(c[1]) + "</span>" + c[0];
      b.addEventListener("click", function () { cat = i; renderCats(); catsEl.children[i].focus(); });
      catsEl.appendChild(b);
    });
  }
  // Arrow keys move inside a radio group, as the platform's segmented controls do.
  function arrows(group, count, get, set) {
    group.addEventListener("keydown", function (e) {
      var d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      set((get() + d + count()) % count());
    });
  }
  arrows(catsEl, function () { return CATS[kind].length; }, function () { return cat; }, function (i) { cat = i; renderCats(); catsEl.children[i].focus(); });

  function setKind(k) {
    kind = k; cat = 0;
    kindBtns.forEach(function (b) {
      var on = b.dataset.kind === k;
      b.setAttribute("aria-checked", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
    });
    renderCats();
  }
  kindBtns.forEach(function (b) { b.addEventListener("click", function () { setKind(b.dataset.kind); b.focus(); }); });
  arrows(form.querySelector(".seg"), function () { return 2; }, function () { return kind === "expense" ? 0 : 1; },
    function (i) { setKind(i ? "income" : "expense"); kindBtns[i].focus(); });

  function bump(el) { el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); }

  function renderBook(fresh) {
    var exp = 0, inc = 0;
    entries.forEach(function (e) { if (e.kind === "expense") exp += e.cents; else inc += e.cents; });
    var expEl = document.getElementById("sum-expense");
    expEl.textContent = money(exp);
    document.getElementById("sum-income").textContent = money(inc);
    document.getElementById("sum-balance").textContent = money(inc - exp);
    var left = BUDGET - exp;
    document.getElementById("sum-left").textContent = left >= 0 ? "剩余 " + money(left) : "超支 " + money(-left);
    var bar = document.getElementById("sum-bar");
    bar.style.width = Math.min(100, (exp / BUDGET) * 100) + "%";
    bar.classList.toggle("over", left < 0);
    if (fresh) bump(fresh.kind === "expense" ? expEl : document.getElementById("sum-income"));

    list.innerHTML = "";
    entries.forEach(function (e, i) {
      var li = document.createElement("li");
      li.className = "entry" + (fresh && i === 0 ? " new" : "");
      var inc = e.kind === "income";
      li.innerHTML = '<span class="badge' + (inc ? " in" : "") + '">' + icon(e.icon) + "</span>" +
        '<span class="who"><b></b><span></span></span>' +
        '<span class="amt' + (inc ? " in" : "") + '">' + (inc ? "+" : "-") + money(e.cents) + "</span>";
      li.querySelector("b").textContent = e.cat;
      li.querySelector(".who span").textContent = "今天" + (e.note ? " · " + e.note : "");
      list.appendChild(li);
    });
  }

  amount.addEventListener("input", function () { error.textContent = ""; amount.removeAttribute("aria-invalid"); });
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var v = parseFloat(amount.value.replace(/[,，\s]/g, ""));
    if (!(v > 0) || v > 1e8) {
      error.textContent = "输入一个大于 0 的金额";
      amount.setAttribute("aria-invalid", "true");
      amount.focus();
      return;
    }
    var c = CATS[kind][cat];
    var entry = { kind: kind, cat: c[0], icon: c[1], note: note.value.trim().slice(0, 40), cents: Math.round(v * 100) };
    entries.unshift(entry);
    if (entries.length > 30) entries.pop();
    amount.value = ""; note.value = "";
    renderBook(entry);
    list.scrollTop = 0;
    // On a phone the totals sit above the form: show them change instead of reopening the keyboard.
    if (window.matchMedia("(max-width: 920px)").matches) {
      amount.blur();
      var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      document.querySelector(".summary").scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    } else {
      amount.focus();
    }
  });

  setKind("expense");
  renderBook(null);
})();

// Copy buttons in the install steps.
document.querySelectorAll(".copy").forEach(function (b) {
  b.addEventListener("click", function () {
    if (!navigator.clipboard) return;
    navigator.clipboard.writeText(b.dataset.copy).then(function () {
      b.textContent = "已复制";
      setTimeout(function () { b.textContent = "复制"; }, 1500);
    });
  });
});

// Once a release exists, the button downloads it; until then it points at the source.
(function () {
  var btn = document.getElementById("download");
  if (!btn || !window.fetch) return;
  fetch("https://api.github.com/repos/muse-z/autoledger/releases/latest")
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function (rel) {
      if (!rel || !rel.html_url) return;
      btn.href = rel.html_url;
      btn.textContent = btn.dataset.release.replace("{v}", rel.tag_name);
      var v = document.getElementById("version");
      if (v) v.textContent = "最新 " + rel.tag_name + " · ";
    })
    .catch(function () {});
})();
