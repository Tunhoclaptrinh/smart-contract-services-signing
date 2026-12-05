/**
 * Contribution statistics from git history, for the "phân công và % đóng góp" section of the
 * LTWNC report (docs/BAO_CAO_VA_BAO_VE.md §5, item g).
 *
 *   node scripts/contribution-stats.mjs [--root <dir>] [--ref origin/main] [--out <file.md>]
 *
 * Reads every sibling repository of this checkout (btl-backend, btl-frontend, btl-backend-*),
 * counts non-merge commits and added/removed lines per member on <ref> (default origin/main), and
 * prints a Markdown table. Lock files, build output, coverage and binary files (screenshots) are not
 * counted as lines. Run `git fetch` in each repo first for fresh numbers.
 *
 * Caveats written into the output: commits and lines are rough measures, not effort or difficulty;
 * work an AI assistant did under a member's account counts for that member; authors are matched to
 * members by the e-mail or name patterns in MEMBERS below, so fix the patterns when a member
 * commits under another identity.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(opt("--root", join(here, "..", "..")));
const ref = opt("--ref", "origin/main");
const out = opt("--out", "");

/** Member id, display name, and case-insensitive patterns matched against "name <email>". */
const MEMBERS = [
  {
    id: "TV1",
    name: "Nguyễn Tiến Tuấn",
    match: [/tunhoclaptrinh/i, /tuannguyentien16/i, /nguyễn tiến tuấn/i],
  },
  {
    id: "TV2",
    name: "Bùi Duy Tuấn Anh",
    match: [/tuananhuhuudu/i, /bùi duy tuấn anh/i],
  },
  {
    id: "TV3",
    name: "Lê Hải Anh (AnChuoisss)",
    match: [/anchuoisss/i, /lehaianhp12345/i, /anleee117/i],
  },
  {
    id: "TV4",
    name: "Nguyễn Quốc Cường",
    match: [/quoccuong2005/i, /cuongnguyen2k5s/i, /nguyen quoc cuong/i],
  },
  {
    id: "TV5",
    name: "Nguyễn Trọng Trường",
    match: [/youngtruong/i, /nguyentrongtruong2005/i, /nguyen trong truong/i],
  },
  { id: "TV6", name: "Trần Anh Sáng", match: [/tran-anh-sang/i, /tasang2k5/i] },
];

const IGNORED_PATH = [
  /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock)$/,
  /(^|\/)(dist|coverage|node_modules|build)\//,
  /\.(png|jpe?g|gif|webp|svg|pdf|ico|woff2?|zip)$/i,
  /\.min\.(js|css)$/,
];

const git = (cwd, gitArgs) =>
  execFileSync("git", gitArgs, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });

function memberOf(author) {
  for (const m of MEMBERS)
    if (m.match.some((re) => re.test(author))) return m.id;
  return "Khác";
}

function repos() {
  return (
    readdirSync(root, { withFileTypes: true })
      .filter(
        (d) =>
          d.isDirectory() &&
          /^(btl-backend|btl-frontend|btl-backend-.+)$/.test(d.name),
      )
      .map((d) => join(root, d.name))
      // A real clone has a .git directory; a linked worktree has a .git file and is skipped.
      .filter(
        (dir) =>
          existsSync(join(dir, ".git")) &&
          statSync(join(dir, ".git")).isDirectory(),
      )
      .sort()
  );
}

const totals = new Map(); // member -> { commits, added, removed, repos:Set }
const perRepo = [];
const skipped = [];
const bump = (id, repo, commits, added, removed) => {
  const t = totals.get(id) ?? {
    commits: 0,
    added: 0,
    removed: 0,
    repos: new Set(),
  };
  t.commits += commits;
  t.added += added;
  t.removed += removed;
  if (commits > 0) t.repos.add(repo);
  totals.set(id, t);
};

for (const dir of repos()) {
  const repo = dir.split("/").pop();
  try {
    git(dir, ["rev-parse", "--verify", `${ref}^{commit}`]);
  } catch {
    skipped.push(repo);
    continue;
  }
  const raw = git(dir, [
    "log",
    ref,
    "--no-merges",
    "--numstat",
    "--format=@@%H\t%an <%ae>",
  ]);
  const byMember = new Map();
  let current = null;
  for (const line of raw.split("\n")) {
    if (line.startsWith("@@")) {
      const author = line.slice(2).split("\t")[1] ?? "";
      current = memberOf(author);
      const s = byMember.get(current) ?? { commits: 0, added: 0, removed: 0 };
      s.commits += 1;
      byMember.set(current, s);
      continue;
    }
    if (!current || !line.trim()) continue;
    const [a, r, path] = line.split("\t");
    if (a === "-" || r === "-" || !path) continue; // binary
    if (IGNORED_PATH.some((re) => re.test(path))) continue;
    const s = byMember.get(current);
    s.added += Number(a);
    s.removed += Number(r);
  }
  perRepo.push({ repo, byMember });
  for (const [id, s] of byMember) bump(id, repo, s.commits, s.added, s.removed);
}

const grand = [...totals.values()].reduce(
  (acc, t) => ({
    commits: acc.commits + t.commits,
    lines: acc.lines + t.added + t.removed,
  }),
  { commits: 0, lines: 0 },
);
const pct = (n, d) => (d === 0 ? "0%" : `${((n / d) * 100).toFixed(1)}%`);
const order = [...MEMBERS.map((m) => m.id), "Khác"];
const nameOf = (id) =>
  MEMBERS.find((m) => m.id === id)?.name ?? "Không khớp thành viên";

const lines = [];
lines.push(`# Thống kê đóng góp theo git`);
lines.push("");
lines.push(
  `Nguồn: \`${ref}\` của ${perRepo.length} repository, tính lúc ${new Date().toISOString().slice(0, 10)}.`,
);
lines.push(
  `Commit không tính merge; dòng thay đổi = thêm + xoá, bỏ tệp khoá, thư mục build/coverage và tệp nhị phân (ảnh).`,
);
lines.push("");
lines.push(
  `| Mã | Thành viên | Commit | % commit | Dòng thay đổi | % dòng | Số repo |`,
);
lines.push(`| --- | --- | ---: | ---: | ---: | ---: | ---: |`);
for (const id of order) {
  const t = totals.get(id);
  if (!t) continue;
  const l = t.added + t.removed;
  lines.push(
    `| ${id} | ${nameOf(id)} | ${t.commits} | ${pct(t.commits, grand.commits)} | ${l.toLocaleString("en-US")} | ${pct(l, grand.lines)} | ${t.repos.size} |`,
  );
}
lines.push(
  `| | **Tổng** | **${grand.commits}** | | **${grand.lines.toLocaleString("en-US")}** | | |`,
);
lines.push("");
lines.push(`## Theo repository (commit)`);
lines.push("");
lines.push(`| Repository | ${order.join(" | ")} |`);
lines.push(`| --- | ${order.map(() => "---:").join(" | ")} |`);
for (const { repo, byMember } of perRepo) {
  lines.push(
    `| ${repo} | ${order.map((id) => byMember.get(id)?.commits ?? 0).join(" | ")} |`,
  );
}
if (skipped.length) {
  lines.push("");
  lines.push(`Bỏ qua (không có \`${ref}\`): ${skipped.join(", ")}.`);
}
lines.push("");
lines.push(`## Lưu ý khi dùng số liệu`);
lines.push("");
lines.push(
  `- Commit và dòng thay đổi là thước đo thô, không phản ánh công sức hay độ khó. Ghi cùng phần mô tả công việc thực tế của từng người.`,
);
lines.push(
  `- Việc trợ lý AI làm dưới tài khoản của một thành viên được tính cho thành viên đó; nếu phải khai báo cách dùng AI thì khai trong báo cáo.`,
);
lines.push(
  `- Ghép tác giả với thành viên bằng mẫu tên, email trong \`MEMBERS\` của script này. Dòng "Khác" khác 0 nghĩa là có người commit bằng danh tính chưa khai báo: sửa mẫu rồi chạy lại.`,
);
lines.push(
  `- Chạy \`git fetch\` ở mọi repo trước khi tính, và chạy lại ngày chốt báo cáo.`,
);

const text = lines.join("\n") + "\n";
if (out) {
  writeFileSync(out, text);
  console.log(`Đã ghi ${out}`);
} else {
  process.stdout.write(text);
}
