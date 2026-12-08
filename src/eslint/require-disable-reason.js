// The machines rules have an escape hatch, an eslint-disable comment, but it
// has to say why: `// eslint-disable-next-line machines/<rule> -- <reason>`.
// A bare `eslint-disable` with no rule names turns these rules off too, so
// it needs a reason as well, and so does an `/* eslint */` config comment that
// sets one to off or warn. Comments that name only other rules are left alone.

// In an `/* eslint */` comment: `machines/x: off`, `"machines/x": ["warn", ...]`.
const turnedDown = (prefix) => new RegExp(`(${prefix}[\\w-]+)["']?\\s*:\\s*\\[?\\s*["']?(?:off|warn|0|1)\\b`, "g");

export default {
  meta: {
    type: "problem",
    docs: { description: "An eslint-disable that covers a machines rule must say why, after `--`." },
    schema: [],
    messages: {
      named:
        "Say why this turns off {{rules}}: `-- <reason>` at the end of the comment. If there's no good reason, fix the code instead.",
      blanket:
        "A bare eslint-disable turns off the machines rules too. Name the rules it's for, and say why: `-- <reason>`.",
    },
  },

  create(context) {
    const prefixes = ["machines/", `${context.id.split("/")[0]}/`];
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          // ESLint reads config only from block comments, and takes the reason after `--`.
          const [setting, reason] = comment.value.split(/\s-{2,}\s/);
          if (comment.type !== "Block" || !/^\s*eslint\s/.test(setting) || reason?.trim()) continue;
          const ours = [...new Set(prefixes)].flatMap((prefix) => [...setting.matchAll(turnedDown(prefix))].map((match) => match[1]));
          if (ours.length) context.report({ loc: comment.loc, messageId: "named", data: { rules: ours.join(", ") } });
        }
        for (const directive of context.sourceCode.getDisableDirectives().directives) {
          if (directive.type === "enable" || directive.justification.trim()) continue;
          const rules = directive.value
            .split(",")
            // ESLint takes `"machines/x"` as `machines/x`.
            .map((rule) => rule.trim().replace(/^(["'])(.*)\1$/, "$2"))
            .filter(Boolean);
          const ours = rules.filter((rule) => prefixes.some((prefix) => rule.startsWith(prefix)));
          if (rules.length && !ours.length) continue;
          const { start, end } = directive.node.loc;
          // A bare disable, or one that names this rule, would also silence
          // this report if it sat on the comment, so it sits one column
          // before the directive starts.
          const hidesItself = !rules.length || ours.some((rule) => rule.endsWith("/require-disable-reason"));
          const column = directive.type === "disable-line" ? -1 : start.column - 1;
          context.report({
            loc: !hidesItself ? directive.node.loc : { start: { line: start.line, column }, end },
            messageId: rules.length ? "named" : "blanket",
            data: { rules: ours.join(", ") },
          });
        }
      },
    };
  },
};
