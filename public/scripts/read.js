const domUpdateAllText = (querySelector, value) => {
  document.querySelectorAll(querySelector).forEach((el) => {
    el.innerText = value;
  });
};

const updateReadingProgress = () => {
  const article = document.querySelector("article");
  const header = document.querySelector("header");

  const articleTop = article.offsetTop;
  const articleHeight = article.offsetHeight;
  const windowHeight = window.innerHeight;
  const scrollY = window.scrollY;

  const start = articleTop - windowHeight;
  const end = articleTop + articleHeight - windowHeight;

  let percentage = ((scrollY - start) / (end - start)) * 100;
  percentage = Math.max(0, Math.min(100, percentage));

  header.style.setProperty("--header-progress", `${percentage}%`);
  header.style.setProperty("--width-progress", `2.5px`);
};

const generateTOC = () => {
  const content = document.getElementById("articleContent");
  const toc = document.getElementById("tableOfContents");
  const headings = (content.shadowRoot ?? content).querySelectorAll("h2, h3");

  toc.innerHTML = "";

  headings.forEach((heading, index) => {
    const id = `heading-${index}`;
    heading.id = id;

    const link = document.createElement("a");
    link.href = `#${id}`;
    link.className = `toc-link block py-1.5 pl-3 border-l-2 border-slate-200 dark:border-slate-700 hover:border-primary-500 dark:hover:border-primary-500 hover:text-primary-600 dark:hover:text-primary-400 transition-colors ${
      heading.tagName === "H3"
        ? "ml-4 text-slate-500 dark:text-slate-500"
        : "text-slate-700 dark:text-slate-300"
    }`;
    link.textContent = heading.textContent;
    link.onclick = (e) => {
      e.preventDefault();
      heading.scrollIntoView({ behavior: "smooth" });
    };

    toc.appendChild(link);
  });
};

let latexJsPromise;
let latexAssetsLoaded = false;
let latexStylesheets = [];

class ArticleLatexMacros {
  static args = { rule: ["H", "r", "r"] };

  constructor(generator) {
    this.generator = generator;
  }

  rule(width, height) {
    const element = this.generator.createElement("span");
    const widthValue = /width/.test(width) ? "100%" : this.safeLength(width, "100%");
    const heightValue = this.safeLength(height, "0.4pt");
    element.setAttribute("aria-hidden", "true");
    element.style.display = "inline-block";
    element.style.width = widthValue;
    element.style.height = heightValue;
    element.style.backgroundColor = "currentColor";
    element.style.verticalAlign = "middle";
    return [element];
  }

  safeLength(value, fallback) {
    const length = value.trim();
    return /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:pt|px|mm|cm|in|em|ex|%)$/.test(length)
      ? length
      : fallback;
  }
}

function removeLatexCommandBlock(source, commandName) {
  const commandPattern = new RegExp(`\\\\${commandName}\\s*\\{`);
  const match = commandPattern.exec(source);
  if (!match) return source;

  const openBrace = source.indexOf("{", match.index);
  let depth = 0;
  for (let index = openBrace; index < source.length; index += 1) {
    if (source[index] === "\\") {
      index += 1;
    } else if (source[index] === "{") {
      depth += 1;
    } else if (source[index] === "}" && --depth === 0) {
      return source.slice(0, match.index) + source.slice(index + 1);
    }
  }

  return source;
}

function normalizeLatexPreviewSpacing(source) {
  let normalized = "";
  for (let index = 0; index < source.length;) {
    if (source.startsWith("\\verb", index)) {
      let delimiterIndex = index + 5;
      if (source[delimiterIndex] === "*") delimiterIndex += 1;
      const delimiter = source[delimiterIndex];
      const closingIndex = delimiter ? source.indexOf(delimiter, delimiterIndex + 1) : -1;
      if (closingIndex !== -1) {
        normalized += source.slice(index, closingIndex + 1);
        index = closingIndex + 1;
        continue;
      }
    }

    if (source.startsWith("\\;", index)) {
      normalized += "\\,";
      index += 2;
      continue;
    }

    normalized += source[index];
    index += 1;
  }
  return normalized;
}

function prepareLatexPreviewSource(source) {
  return normalizeLatexPreviewSpacing(removeLatexCommandBlock(source, "lstset")
    .replace(/\\begin\s*\{\s*lstlisting\*?\s*\}(?:\s*\[[^\]]*\])?([\s\S]*?)\\end\s*\{\s*lstlisting\*?\s*\}/g, (_block, code) => {
      const lines = code.replace(/^\r?\n/, "").replace(/\r?\n$/, "").split(/\r?\n/);
      const delimiters = "|!+;@/:?%^~`#$&*_-=<>[](){}";
      const renderedLines = lines.map((line) => {
        const delimiter = [...delimiters].find((candidate) => !line.includes(candidate)) || "|";
        return `\\verb${delimiter}${line || " "}${delimiter}`;
      });
      return `\\begin{quote}${renderedLines.length ? `\n${renderedLines.join("\\newline\n")}\n` : ""}\\end{quote}`;
    }));
}

const renderLatexArticle = async (container, source) => {
  container.classList.add("latex-preview");
  latexJsPromise ??= import("https://cdn.jsdelivr.net/npm/latex.js/dist/latex.js")
    .then(({ HtmlGenerator, parse }) => ({ HtmlGenerator, parse }));
  const { HtmlGenerator, parse } = await latexJsPromise;
  const generator = new HtmlGenerator({
    hyphenate: false,
    CustomMacros: ArticleLatexMacros,
  });
  let latexSource = ["parindent", "parskip"].reduce((currentSource, lengthName) => {
    const declarationPattern = new RegExp(`\\\\newlength\\s*\\{\\s*\\\\${lengthName}\\s*\\}`);
    const setLengthPattern = new RegExp(`(\\\\setlength\\s*\\{\\s*\\\\${lengthName}\\s*\\})`);
    return declarationPattern.test(currentSource) || !setLengthPattern.test(currentSource)
      ? currentSource
      : currentSource.replace(setLengthPattern, (setLength) => `\\newlength{\\${lengthName}}\n${setLength}`);
  }, prepareLatexPreviewSource(source));
  const hasDocumentStart = /\\begin\s*\{\s*document\s*\}/.test(latexSource);
  const hasDocumentEnd = /\\end\s*\{\s*document\s*\}/.test(latexSource);
  if (hasDocumentStart && !hasDocumentEnd) {
    latexSource += "\n\\end{document}";
  }
  parse(latexSource, { generator });

  if (!latexAssetsLoaded) {
    const assetsBaseUrl = "https://cdn.jsdelivr.net/npm/latex.js/dist/";
    const assets = generator.stylesAndScripts(assetsBaseUrl);
    latexStylesheets = [...assets.querySelectorAll('link[rel="stylesheet"]')];
    const baseScript = assets.querySelector("script");

    ["fonts/cmu.css", "fonts/katex.css"].forEach((fontStylesheet) => {
      const href = new URL(fontStylesheet, assetsBaseUrl).href;
      if (!document.head.querySelector(`link[href="${href}"]`)) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = href;
        document.head.appendChild(link);
      }
    });

    if (baseScript) {
      document.head.appendChild(baseScript);
    }
    latexAssetsLoaded = true;
  }

  const shadowRoot = container.shadowRoot ?? container.attachShadow({ mode: "open" });
  const page = document.createElement("div");
  page.className = "page";
  page.append(generator.domFragment());

  const shadowStyles = document.createElement("style");
  shadowStyles.textContent = `
    .page {
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: auto;
      width: 100%;
      min-width: 0;
      max-width: 100%;
      margin: 0;
      padding: 0;
      color: inherit;
      text-align: left;
    }

    .body {
      grid-column: 1;
      grid-row: 1;
      width: 100%;
      min-width: 0;
      max-width: 100%;
    }

    .katex-display {
      max-width: 100%;
      overflow-x: auto;
      overflow-y: hidden;
    }
  `;
  shadowRoot.replaceChildren(...latexStylesheets, shadowStyles, page);
  generator.applyLengthsAndGeometryToDom(container);
  container.style.setProperty("--size", "14pt");
};

const renderArticle = async (format = "markdown") => {
  const container = document.getElementById("articleContent");
  const body = JSON.parse(
    document.getElementById("articleContent").textContent
  );

  if (format === "latex") {
    try {
      await renderLatexArticle(container, body);
    } catch (error) {
      container.classList.add("latex-preview");
      container.textContent = `LaTeX rendering error: ${error.message}`;
    }
    generateTOC();
    return;
  }

  if (format !== "markdown") {
    throw new Error(`Unsupported post format: ${format}`);
  }

  marked.setOptions({
    highlight: function (code, lang) {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(code, { language: lang }).value;
      }
      return hljs.highlightAuto(code).value;
    },
    breaks: true,
    gfm: true,
  });

  container.innerHTML = marked.parse(body);

  container.querySelectorAll("pre").forEach((pre) => {
    pre.style.position = "relative";
    const btn = document.createElement("button");
    btn.className = "copy-btn";
    btn.innerHTML =
      '<svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"></path></svg>';
    btn.onclick = () => copyCode(pre, btn);
    pre.appendChild(btn);
  });

  generateTOC();
};

const estimateReadingTime = (text) => {
  const wordsPerMinute = 260;
  const words = text.trim().split(/\s+/).length;
  const minutes = Math.ceil(words / wordsPerMinute);
  return `${minutes} min read`;
};

const getViewsCount = async (postId) => {
  try {
    const res = await fetch(`/api/stats/read:${postId}`);
    const data = await res.json();
    return Number(data.totalRequests ?? 0);
  } catch (err) {
    console.error("Failed to load views count", err);
    return 0;
  }
};

const updatePostMeta = (header) => {
  domUpdateAllText(".article-date", timeago(header.date));
  domUpdateAllText(
    ".article-reading-time",
    estimateReadingTime(document.getElementById("articleContent").textContent)
  );

  getViewsCount(header.filename.split(".")[0]).then((views) => {
    document.querySelector(".article-views-parent").classList.remove("opacity-0");
    domUpdateAllText(".article-views", `${formatHumanNumber(views)} views`);
  });
};

const initRead = () => {};

document.addEventListener("DOMContentLoaded", initRead);
window.addEventListener("scroll", updateReadingProgress);
