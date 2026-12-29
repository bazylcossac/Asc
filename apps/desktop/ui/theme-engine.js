/**
 * The colors and the custom CSS of themes that the user makes or imports. See docs/themes.md.
 * This is a plain script and not a module, because startup.js needs it before the first paint.
 * `custom_themes.rs` checks the same rules before it saves a theme.
 */
globalThis.ascThemes = (() => {
  const root = globalThis.document?.documentElement;
  /** Every color of a theme besides `canvas`. Fills lie on other colors, so only they may be see-through. */
  const FILLS = ["border", "edge", "soft", "hover", "active", "track"];
  const TOKENS = [
    "sidebar", "panel", "message", "foreground", "secondary", "muted", "accent", "primary", "primary-text", "focus",
    ...FILLS, "error", "error-bar", "warn", "warn-bar", "ok",
    "code-keyword", "code-string", "code-number", "code-title", "code-type",
  ];
  /** Signals and code start from the colors of Dark and Light in style.css. */
  const SIGNALS = {
    dark: { error: "#ff9d97", "error-bar": "#ef5f57", warn: "#f2bd62", "warn-bar": "#e0a03a", ok: "#3ecf8e", "code-keyword": "#c4a7ff", "code-string": "#a5dba0", "code-number": "#f0b27a", "code-title": "#82bdff", "code-type": "#7fd6d2" },
    light: { error: "#b3261e", "error-bar": "#dc4a41", warn: "#935200", "warn-bar": "#dd9420", ok: "#22a06b", "code-keyword": "#7c3aed", "code-string": "#1a7f37", "code-number": "#9a5200", "code-title": "#0b63c5", "code-type": "#0f6e78" },
  };
  const CSS_LIMIT = 100_000;
  const READABLE = 4.5;

  const hex = (channels) => "#" + channels.map((value) => Math.round(Math.max(0, Math.min(255, value))).toString(16).padStart(2, "0")).join("");
  const channels = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));

  /** `full` is what 100% stands for. */
  function amount(text, full) {
    if (text === "none") return 0;
    const [, number, unit] = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg)?$/.exec(text) || [];
    return unit === "%" ? number / 100 * full : Number(number);
  }

  const fromHsl = (hue, saturation, light) => [0, 8, 4].map((shift) => {
    const step = (shift + (((hue % 360) + 360) % 360) / 30) % 12;
    return 255 * (light - saturation * Math.min(light, 1 - light) * Math.max(-1, Math.min(step - 3, 9 - step, 1)));
  });
  function fromOklch(light, chroma, hue) {
    const [a, b] = [Math.cos, Math.sin].map((turn) => chroma * turn(hue * Math.PI / 180));
    const [l, m, s] = [[.3963377774, .2158037573], [-.1055613458, -.0638541728], [-.0894841775, -1.291485548]]
      .map(([x, y]) => (light + x * a + y * b) ** 3);
    return [
      4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
      -.0041960863 * l - .7034186147 * m + 1.707614701 * s,
    ].map((value) => 255 * (value <= .0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - .055));
  }

  /** Reads hex, rgb(), hsl() and oklch(). Gives "#rrggbb" or "#rrggbbaa", or null for anything else. */
  function color(value) {
    if (typeof value !== "string" || value.length > 80) return null;
    const text = value.trim().toLowerCase();
    if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(text)) {
      const long = text.length < 6 ? "#" + [...text.slice(1)].map((digit) => digit + digit).join("") : text;
      return long.length === 9 && long.endsWith("ff") ? long.slice(0, 7) : long;
    }
    const [, kind, inside] = /^(rgb|hsl|oklch)a?\(([^()]*)\)$/.exec(text) || [];
    const parts = inside?.split(/[\s,/]+/).filter(Boolean) ?? [];
    if (parts.length < 3 || parts.length > 4) return null;
    const full = { rgb: [255, 255, 255], hsl: [360, 1, 1], oklch: [1, .4, 360] }[kind];
    const numbers = parts.map((part, index) => amount(part, full[index] ?? 1));
    if (!numbers.every(Number.isFinite)) return null;
    const [x, y, z, alpha = 1] = numbers;
    const found = hex(kind === "rgb" ? [x, y, z] : kind === "hsl" ? fromHsl(x, y, z) : fromOklch(x, y, z));
    return alpha >= 1 ? found : found + hex([alpha * 255]).slice(1);
  }

  const mix = (from, to, share) => {
    const end = channels(to);
    return hex(channels(from).map((value, index) => value + (end[index] - value) * share));
  };
  /** The color that a see-through one makes on another. */
  const over = (color, under) => color.length === 9 ? mix(under, color, parseInt(color.slice(7), 16) / 255) : color;
  const brightness = (color) => {
    const [red, green, blue] = channels(color).map((value) => value / 255 <= .04045 ? value / 255 / 12.92 : ((value / 255 + .055) / 1.055) ** 2.4);
    return .2126 * red + .7152 * green + .0722 * blue;
  };
  function contrast(one, other) {
    const [low, high] = [brightness(one), brightness(other)].sort((a, b) => a - b);
    return (high + .05) / (low + .05);
  }
  /** Moves a color toward black or white until it can be read on all these surfaces. */
  function readable(color, surfaces) {
    const pole = contrast("#ffffff", surfaces[0]) >= contrast("#000000", surfaces[0]) ? "#ffffff" : "#000000";
    let found = color;
    for (let step = 1; step <= 20 && surfaces.some((surface) => contrast(found, surface) < READABLE); step++) found = mix(color, pole, step / 20);
    return found;
  }

  /** All colors of a theme: its own, and the others made from its canvas and accent. */
  function colors({ appearance, canvas, accent, colors: own = {} }) {
    const light = appearance === "light";
    const all = { background: canvas };
    const set = (name, value) => { all[name] = own[name] ?? value(); };
    set("foreground", () => readable(mix(canvas, light ? "#000000" : "#ffffff", light ? .9 : .95), [canvas]));
    const text = all.foreground;
    set("sidebar", () => mix(canvas, text, light ? .02 : .04));
    set("panel", () => light ? mix(canvas, "#ffffff", .6) : mix(canvas, text, .055));
    set("message", () => mix(canvas, text, light ? .07 : .1));
    const surfaces = [canvas, all.panel, all.sidebar];
    set("secondary", () => readable(mix(canvas, text, .82), surfaces));
    set("muted", () => readable(mix(canvas, text, .6), surfaces));
    set("accent", () => readable(accent, surfaces));
    set("primary", () => accent);
    set("primary-text", () => {
      const [dark, white] = [mix(all.primary, "#000000", .8), "#ffffff"];
      return readable(contrast(dark, all.primary) >= contrast(white, all.primary) ? dark : white, [all.primary]);
    });
    set("focus", () => mix(canvas, all.primary, .75));
    for (const [name, alpha] of Object.entries(light
      ? { border: "1a", edge: "2b", soft: "0a", hover: "0a", active: "12", track: "38" }
      : { border: "17", edge: "21", soft: "0a", hover: "0d", active: "17", track: "33" })) set(name, () => text + alpha);
    for (const [name, value] of Object.entries(SIGNALS[light ? "light" : "dark"])) set(name, () => name.endsWith("-bar") ? value : readable(value, surfaces));
    return all;
  }

  /** The text that is hard to read, as [text, what it lies on, contrast], from the worst. */
  function faint(theme) {
    const all = colors(theme);
    const pairs = [
      ["foreground", "background"], ["foreground", "sidebar"], ["foreground", "panel"], ["foreground", "message"],
      ["secondary", "background"], ["secondary", "panel"], ["muted", "background"], ["muted", "panel"],
      ["accent", "background"], ["accent", "panel"], ["primary-text", "primary"], ["error", "panel"], ["warn", "panel"],
    ];
    return pairs.map(([text, under]) => [text, under, contrast(all[text], all[under])])
      .filter(([, , found]) => found < READABLE).sort((a, b) => a[2] - b[2]);
  }

  /** CSS reads `\75 rl(` as `url(`. */
  const plain = (css) => css.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|\r\n|([^]))/gi, (_, code, char) => {
    if (!code) return !char || /[\r\n\f]/.test(char) ? "" : char;
    const point = parseInt(code, 16);
    return point && point <= 0x10ffff ? String.fromCodePoint(point) : "\ufffd";
  });
  /**
   * What in this CSS could load something from outside the theme. A theme can come from a stranger,
   * and an address can carry what is on the screen. Only pictures inside the CSS (data:image/) and
   * parts of the page (#id, also written as %23id inside a picture) are left. It also looks into
   * strings and comments, so it can refuse too much, but not too little.
   */
  function loads(css) {
    const found = new Set();
    for (const text of [css, plain(css)]) {
      for (const [, name] of text.matchAll(/(@import|image-set\(|image\(|src\()/gi)) found.add(name.toLowerCase().replace("(", "()"));
      if (/url\((?![ \t\r\n\f]*["']?(?:data:image\/|#|%23))/i.test(text)) found.add("url()");
    }
    return [...found];
  }

  /*
   * Where custom CSS reaches. The user gives consent in the message area: there are the questions
   * of a model with access to the computer, private values and the choice of the access. So a rule
   * only applies inside the regions, or paints the background of the surfaces. A region clips what
   * is in it, so nothing can lie over the message area either. Menus, dialogs and settings are out
   * of reach in the same way. The browser enforces it with @scope, and without that no CSS applies.
   */
  const REGIONS = ":is(.side-body.chat-only, .titlebar, .messages, .shots)";
  /** Controls of the window, and the record of what a model did and what the user allowed. */
  const KEPT = ":is(.side-foot, .window-buttons, .overlay-buttons, #show-sidebar, .steps, .answered, .secret-value)";
  const SURFACES = ":is(.shell, .sidebar, .titlebar, .workspace, .messages, .shots)";
  const FRAME = `${REGIONS} { contain: paint !important; }
    @scope (${REGIONS} > :not(${KEPT})) to (${KEPT}) {}
    @scope (${SURFACES}) to (:scope > *) {}`;

  /**
   * In @scope, `.sidebar .thread` looks for the sidebar inside the scope too, unless the selector
   * names :scope. This adds it in a form that is always true. What the rule styles still has to be
   * in the scope, so a selector that this gets wrong matches nothing.
   */
  const ANYWHERE = ":not(:where(:scope:not(*)))";
  function anywhere(list) {
    const parts = [""];
    let depth = 0;
    for (const [piece] of list.matchAll(/\\[^]|"(?:\\[^]|[^"\\])*"|[^]/g)) {
      if (piece === "(" || piece === "[") depth++;
      if (piece === ")" || piece === "]") depth--;
      if (piece === "," && !depth) parts.push("");
      else parts[parts.length - 1] += piece;
    }
    return parts.map((part) => part.trim().replace(/^(?:\*|(?:[\w-]|[^\0-\x7f]|\\[^])+)?/, (name) => name + ANYWHERE)).join(", ");
  }

  /** The rules as text, without those that act on the whole page, such as @property or @font-face. */
  function rulesOf(list, body, nested = false) {
    return [...list].flatMap((rule) => {
      const type = rule.constructor.name;
      const inner = () => rulesOf(rule.cssRules ?? [], body, nested || type === "CSSStyleRule").join("\n");
      if (type === "CSSStyleRule") {
        const [own, more] = [body(rule.style), inner()];
        const selector = nested ? rule.selectorText : anywhere(rule.selectorText);
        return own || more ? [`${selector} { ${own} ${more} }`] : [];
      }
      if (type === "CSSNestedDeclarations") return [body(rule.style)];
      if (type === "CSSMediaRule" || type === "CSSSupportsRule" || type === "CSSContainerRule") {
        return [`@${type.slice(3, -4).toLowerCase()} ${rule.conditionText} { ${inner()} }`];
      }
      // The names of animations belong to the whole page. This keeps those of Asc as they are.
      return type === "CSSKeyframesRule" && body !== background && /^theme-[\w-]+$/.test(rule.name) ? [rule.cssText] : [];
    });
  }
  function background(style) {
    const names = new Set([...style].filter((name) => name.startsWith("background")));
    // With var() inside, only the short form has the value.
    if (style.getPropertyValue("background")) names.add("background");
    return [...names].filter((name) => style.getPropertyValue(name))
      .map((name) => `${name}: ${style.getPropertyValue(name)}${style.getPropertyPriority(name) && " !important"};`).join(" ");
  }

  const canStyle = !!globalThis.document && "adoptedStyleSheets" in document && typeof globalThis.CSSScopeRule === "function";
  /** Null when this CSS cannot be used here. */
  function sheetOf(css) {
    if (!css || !canStyle || css.length > CSS_LIMIT) return null;
    const source = new CSSStyleSheet();
    source.replaceSync(css);
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(FRAME);
    const [, regions, surfaces] = sheet.cssRules;
    if (!(regions instanceof CSSScopeRule && surfaces instanceof CSSScopeRule)) return null;
    for (const [scope, body] of [[surfaces, background], [regions, (style) => style.cssText]]) {
      for (const text of rulesOf(source.cssRules, body)) {
        if (loads(text).length) continue;
        // It takes exactly one rule, so a text that would end the scope early does not get in.
        try { scope.insertRule(text, scope.cssRules.length); } catch { /* The browser does not know this rule. */ }
      }
    }
    return sheet;
  }

  let current = null;
  let paint;
  let styled = { css: "", sheet: null };
  /** The parts of the page that ask the user to decide something now. */
  const guards = new Set();
  function show(theme) {
    if (!canStyle) {
      // An old browser gets the colors only.
      for (const name of ["background", ...TOKENS]) root.style.removeProperty("--" + name);
      if (theme) for (const [name, value] of Object.entries(colors(theme))) root.style.setProperty("--" + name, value);
      return;
    }
    // A rule and not the style of the page, so the glass of the overlay can still replace some.
    const list = theme ? Object.entries(colors(theme)).filter(([, value]) => color(value)).map(([name, value]) => `--${name}: ${value};`) : [];
    const css = theme?.css ?? "";
    if (css !== styled.css) styled = { css, sheet: sheetOf(css) };
    if (styled.sheet) styled.sheet.disabled = guards.size > 0;
    const next = theme ? new CSSStyleSheet() : null;
    next?.replaceSync(`:root { ${list.join(" ")} }`);
    const others = document.adoptedStyleSheets.filter((sheet) => sheet !== paint && !sheet.ascCustom);
    if (styled.sheet) styled.sheet.ascCustom = true;
    document.adoptedStyleSheets = [...others, ...(next ? [next] : []), ...(theme && styled.sheet ? [styled.sheet] : [])];
    paint = next;
  }

  /** Puts a theme over the one of the account, or takes it off again. */
  function wear(theme) {
    current = theme || null;
    root.dataset.theme = current?.appearance ?? (localStorage.getItem("theme") || "dark");
    if (current) root.dataset.custom = current.id || "new";
    else delete root.dataset.custom;
    show(current);
    document.dispatchEvent(new Event("custom-theme-changed"));
  }

  return {
    TOKENS, FILLS, CSS_LIMIT, color, mix, over, contrast, colors, faint, loads, wear,
    get current() { return current; },
    /** The landscape that goes with the custom theme. */
    get scene() { return current && (current.scene || current.appearance); },
    /** While the user decides about an action or a private value, custom CSS is off everywhere. */
    guard(on, who = "question") {
      if (on) guards.add(who);
      else guards.delete(who);
      if (styled.sheet) styled.sheet.disabled = guards.size > 0;
    },
    /** Shows the theme that Rust left for this window. The dashboard has none. */
    start() {
      let saved = null;
      try {
        if (!root.classList.contains("web")) saved = JSON.parse(localStorage.getItem("customTheme"));
        wear(saved);
      } catch (error) {
        console.error("Could not show the custom theme:", error);
        wear(null);
      }
    },
  };
})();
