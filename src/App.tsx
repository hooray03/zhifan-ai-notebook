import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  causes,
  topics,
  type Cause,
  type Mistake,
  type Practice,
  type Snapshot,
  type Topic,
} from "../shared/domain";
import { api } from "./api";

function Recent({ values }: { values: boolean[] }) {
  if (!values.length) return null;
  return (
    <span className="recent">
      最近 {values.length} 次
      {values.map((value, i) => (
        <i
          key={i}
          className={value ? "right" : "wrong"}
          aria-label={value ? "答对" : "答错"}
        >
          {value ? "✓" : "×"}
        </i>
      ))}
    </span>
  );
}

const percentage = (value: number | null) =>
  value === null ? "暂无" : `${Math.round(value * 100)}%`;
const dateLabel = (value: string) =>
  new Date(value).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      aria-labelledby="modal-title"
    >
      <div className="dialog-heading">
        <h2 id="modal-title">{title}</h2>
        <button className="icon-button" aria-label="关闭窗口" onClick={onClose}>
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}

export default function App() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [view, setView] = useState<"overview" | "all" | "pending">("overview");
  const [topic, setTopic] = useState<Topic | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [practice, setPractice] = useState<Practice | null>(null);
  const [answer, setAnswer] = useState("");
  const [addError, setAddError] = useState("");
  const [practiceError, setPracticeError] = useState("");
  const formId = useRef(crypto.randomUUID());

  async function refresh() {
    const snapshot = await api<Snapshot>("/snapshot");
    setData(snapshot);
    return snapshot;
  }
  useEffect(() => {
    refresh().catch(() =>
      setError(
        "暂时连接不到本地服务。请确认 npm.cmd run dev 仍在运行，再点击重试。",
      ),
    );
  }, []);
  async function action(label: string, work: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败，请重试。");
    } finally {
      setBusy("");
    }
  }
  const selected = data?.mistakes.find((m) => m.id === selectedId);
  const detailRef = useRef<HTMLDivElement>(null);
  function navigate(next: typeof view) {
    setView(next);
    setTopic(null);
    setSelectedId(null);
    setNotice("");
    window.scrollTo(0, 0);
  }
  function showOverview() {
    navigate("overview");
  }
  useEffect(() => {
    if (selectedId && window.matchMedia("(max-width: 800px)").matches)
      detailRef.current?.scrollIntoView({ block: "start" });
  }, [selectedId]);
  const sortedTopics = [...(data?.topics || [])].sort(
    (a, b) =>
      b.count - a.count || topics[a.topic].order - topics[b.topic].order,
  );
  const filtered = (data?.mistakes || []).filter((m) =>
    view === "pending"
      ? !m.confirmed
      : topic
        ? m.confirmed && m.topic === topic
        : true,
  );
  const showList = view !== "overview" && !!data?.metrics.total;
  const repeated = sortedTopics.filter((t) => t.count >= 2).length;

  async function importSamples() {
    await action("导入样例", async () => {
      const snapshot = await api<Snapshot>("/samples/import", "POST", {});
      setData(snapshot);
      showOverview();
      setNotice(
        data?.metrics.samplesHidden
          ? "已恢复示例及之前的分类和练习记录。"
          : "已补齐 20 道示例，未调用 AI，也没有导入模拟成绩。",
      );
    });
  }
  function hideSamples() {
    if (
      !window.confirm(
        "只看自己的错题？示例及关联作答将暂时退出统计和导出，可随时恢复。",
      )
    )
      return;
    return action("隐藏示例", async () => {
      setData(await api<Snapshot>("/samples", "DELETE", { confirm: true }));
      showOverview();
      setNotice(
        "示例已隐藏，个人记录已保留。点击「恢复示例」可找回之前的进度。",
      );
    });
  }
  async function addMistake(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setAddError("");
    setBusy("保存错题");
    try {
      const item = await api<Mistake>("/mistakes", "POST", {
        id: formId.current,
        problem: form.get("problem"),
        work: form.get("work"),
        textConfirmed: form.get("confirmed") === "on",
      });
      formId.current = crypto.randomUUID();
      await refresh();
      setSelectedId(item.id);
      setView("pending");
      setTopic(null);
      setShowAdd(false);
      setNotice("");
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "保存失败，请重试。");
    } finally {
      setBusy("");
    }
  }
  function chooseTopic(value: Topic) {
    navigate("all");
    setTopic(value);
  }
  async function openPractice(value: Topic, mistakeId?: string) {
    const result = await api<Practice>("/practices", "POST", {
      topic: value,
      mistakeId,
    });
    setPractice(result);
    setAnswer("");
    setPracticeError("");
    await refresh();
  }
  function startPractice(value: Topic, mistakeId?: string) {
    return action("准备复习", () => openPractice(value, mistakeId));
  }
  async function submitAnswer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!practice || busy) return;
    setPracticeError("");
    setBusy("检查答案");
    try {
      const result = await api<Practice>(
        `/practices/${practice.id}/answer`,
        "POST",
        {
          answer,
          checkpoint: practice.checkpointPrompt
            ? new FormData(event.currentTarget).get("checkpoint")
            : undefined,
        },
      );
      setPractice(result);
      await refresh();
    } catch (err) {
      setPracticeError(
        err instanceof Error ? err.message : "提交失败，请重试。",
      );
    } finally {
      setBusy("");
    }
  }

  const currentTopic = data?.topics.find((t) => t.topic === practice?.topic);
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#main">
          <span className="brand-symbol">返</span>
          <span>
            知返<small>把错题，变成下一步。</small>
          </span>
        </a>
        <div className="workspace-label">初中数学 · 一元一次方程</div>
        <nav aria-label="主导航">
          {(["overview", "all", "pending"] as const).map((key, i) => (
            <button
              key={key}
              className={view === key ? "nav-item active" : "nav-item"}
              aria-current={view === key ? "page" : undefined}
              onClick={() => navigate(key)}
            >
              <span aria-hidden="true">{["◫", "≡", "◎"][i]}</span>
              {["知识点概览", "全部错题", "待确认"][i]}
              {key !== "overview" && (
                <b>
                  {(key === "all"
                    ? data?.metrics.total
                    : data?.metrics.pending) ?? 0}
                </b>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <span className={`status-dot ${data?.aiEnabled ? "online" : ""}`} />
          <span>
            {data?.aiEnabled ? "AI 已配置 · 逐题授权" : "离线模式 · 手动归类"}
          </span>
        </div>
      </aside>

      <main id="main">
        <header className="topbar">
          <span>我的错题本</span>
          <div>
            {!!data?.metrics.total && (
              <>
                {data.metrics.sampleCount < 20 && (
                  <button
                    className="text-button"
                    disabled={!!busy}
                    onClick={importSamples}
                  >
                    {data.metrics.samplesHidden
                      ? "恢复示例"
                      : data.metrics.sampleCount
                        ? "补齐示例"
                        : "导入示例"}
                  </button>
                )}
                {data.metrics.sampleCount > 0 && (
                  <button
                    className="text-button"
                    disabled={!!busy}
                    onClick={hideSamples}
                  >
                    隐藏示例
                  </button>
                )}
              </>
            )}
            <a href="/api/export" download>
              导出记录
            </a>
          </div>
        </header>
        <div className="main-content">
          <section className="page-heading">
            <div>
              <h1>
                {view === "overview"
                  ? "知识点概览"
                  : view === "pending"
                    ? "待确认"
                    : topic
                      ? topics[topic].label + " · 错题"
                      : "全部错题"}
              </h1>
              {view === "overview" && !!data?.metrics.confirmed && (
                <p>
                  已归类 {data.metrics.confirmed} 道 · {repeated}{" "}
                  个知识点反复出错 · 已复练 {data.metrics.reviewed} 道
                </p>
              )}
              {topic && (
                <button className="text-button" onClick={() => setTopic(null)}>
                  查看全部错题
                </button>
              )}
            </div>
            <button
              className="button primary"
              disabled={!!busy}
              onClick={() => {
                setAddError("");
                setShowAdd(true);
              }}
            >
              ＋ 录入错题
            </button>
          </section>
          {error && (
            <div className="message error" role="alert">
              {error}
              <button
                onClick={() =>
                  action("重试", async () => {
                    await refresh();
                  })
                }
                disabled={!!busy}
              >
                刷新重试
              </button>
            </div>
          )}
          {notice && (
            <div className="message success" role="status">
              {notice}
            </div>
          )}
          {busy && (
            <div className="busy-bar" role="status">
              <span className="spinner" />
              {busy}中
              {busy === "AI 分析"
                ? "，最多等待约 15 秒；失败后仍可人工归类。"
                : "…"}
            </div>
          )}
          {!data ? (
            <section className="empty-state">
              <h2>{error ? "服务尚未连接" : "正在打开你的错题本…"}</h2>
              <p>数据保存在本机 SQLite 中，不会上传你的整个错题本。</p>
            </section>
          ) : (
            <>
              {data.activePractice && (
                <div className="resume-bar">
                  <div>
                    <strong>上次的练习还在这里</strong>
                    <span>刷新或重启后也可以继续。</span>
                  </div>
                  <button
                    className="button"
                    onClick={() => {
                      setPractice(data.activePractice);
                      setAnswer("");
                      setPracticeError("");
                    }}
                  >
                    继续复习
                  </button>
                </div>
              )}

              {view === "overview" &&
                data.metrics.total > 0 &&
                !data.metrics.confirmed && (
                  <div className="resume-bar">
                    <div>
                      <strong>还差一步就能开始练习</strong>
                      <span>先核对一道题的知识点，错因不确定也可以保留。</span>
                    </div>
                    <button
                      className="button"
                      onClick={() => {
                        setView("pending");
                        setSelectedId(data.mistakes[0].id);
                      }}
                    >
                      去核对
                    </button>
                  </div>
                )}
              {view === "overview" && data.metrics.confirmed > 0 && (
                <>
                  {data.metrics.sampleCount > 0 && (
                    <p className="demo-info">
                      含 {data.metrics.sampleCount}{" "}
                      道示例。练习成绩仅来自你的实际作答，点击「隐藏示例」只看个人记录。
                    </p>
                  )}
                  <div className="section-heading">
                    <h2>今天想练什么？</h2>
                    {data.metrics.pending > 0 && (
                      <button
                        className="text-button"
                        onClick={() => navigate("pending")}
                      >
                        还有 {data.metrics.pending} 道待确认
                      </button>
                    )}
                  </div>
                  <p className="plot-key">
                    条长表示已归类错题数量，按题数从多到少排列。最近作答从左到右，最右是最新一次。
                  </p>
                  <section className="review-list" aria-label="知识点概览">
                    {sortedTopics
                      .filter((t) => t.count)
                      .map((item, i) => (
                        <article
                          key={item.topic}
                          className="topic-card review-line"
                          style={{ animationDelay: i * 60 + "ms" }}
                        >
                          <div>
                            <div className="topic-title">
                              <h3>
                                <button
                                  className="title-button"
                                  onClick={() => chooseTopic(item.topic)}
                                >
                                  {topics[item.topic].label}
                                </button>
                              </h3>
                              <button
                                className={item.count >= 2 ? "tag warm" : "tag"}
                                onClick={() => chooseTopic(item.topic)}
                              >
                                {item.count >= 2 ? "反复出现 · " : ""}
                                {item.count} 道错题 ›
                              </button>
                            </div>
                            <div className="volume-track" aria-hidden="true">
                              <div
                                style={{
                                  width: percentage(
                                    item.count / sortedTopics[0].count,
                                  ),
                                }}
                              />
                            </div>
                            <p>
                              {Object.entries(item.causes)
                                .sort(([, a], [, b]) => b - a)
                                .map(
                                  ([key, n]) => causes[key as Cause] + " " + n,
                                )
                                .join(" · ")}
                            </p>
                          </div>
                          <div className="progress-note">
                            <Recent values={item.recent} />
                            <strong>
                              {!item.attempts
                                ? "待复习"
                                : item.streak === 0
                                  ? "仍需巩固"
                                  : item.streak === 1
                                    ? "已答对一次"
                                    : "待间隔复测"}
                            </strong>
                            {item.attempts > 0 && (
                              <span>
                                已练 {item.attempts} 次，答对 {item.correct} 次
                              </span>
                            )}
                            {item.nextReviewAt && (
                              <span>
                                {Date.parse(item.nextReviewAt) <= Date.now()
                                  ? "已到复习时间"
                                  : "建议再练：" + dateLabel(item.nextReviewAt)}
                              </span>
                            )}
                          </div>
                          <button
                            className="button primary topic-action"
                            disabled={!!busy || !!data.activePractice}
                            onClick={() => startPractice(item.topic)}
                          >
                            练这个知识点 ↗
                          </button>
                        </article>
                      ))}
                  </section>
                </>
              )}

              {!data.metrics.total && (
                <section className="welcome">
                  <div className="notebook-art" aria-hidden="true">
                    <span>x + 3 = 7</span>
                    <i />
                    <i />
                    <b>重新理解，比重复收藏重要。</b>
                  </div>
                  <div>
                    <span className="eyebrow">初中数学 · 一元一次方程</span>
                    <h2>从反复出错的那一步开始练</h2>
                    <p>
                      {data.metrics.samplesHidden
                        ? "示例已隐藏，之前的修改和作答都还在。可以恢复示例，或直接录入自己的题。"
                        : "可以先录入自己的题，或导入 20 道示例看看错误分布。示例有预设分类，导入免费，可随时隐藏。"}
                    </p>
                    <button
                      className="button primary"
                      disabled={!!busy}
                      onClick={importSamples}
                    >
                      {data.metrics.samplesHidden
                        ? "恢复 20 道示例"
                        : "导入 20 道示例"}
                    </button>
                  </div>
                </section>
              )}

              {showList && (
                <section className="notebook-section">
                  <div
                    className={"notebook-layout" + (selected ? " reading" : "")}
                  >
                    <div className="mistake-list">
                      {!filtered.length && (
                        <div className="list-empty">
                          这里暂时没有记录。
                          {data.metrics.pending > 0
                            ? "先去“待确认”核对题目。"
                            : "可以录入一道新错题。"}
                        </div>
                      )}
                      {filtered.map((item) => (
                        <button
                          key={item.id}
                          className={`mistake-row ${selectedId === item.id ? "selected" : ""}`}
                          onClick={() => setSelectedId(item.id)}
                        >
                          <span
                            className={`record-mark ${item.confirmed ? "confirmed" : ""}`}
                          >
                            {item.confirmed ? "✓" : "?"}
                          </span>
                          <span className="row-body">
                            <strong>
                              {item.source === "sample" && (
                                <span className="tag">示例</span>
                              )}{" "}
                              {item.problem}
                            </strong>
                            <small>
                              {item.confirmed && item.topic
                                ? `${topics[item.topic].label} · ${causes[item.cause!]}`
                                : item.diagnosis?.topic
                                  ? topics[item.diagnosis.topic].label +
                                    " · 待确认"
                                  : "待补充归类"}
                            </small>
                          </span>
                          <span>↗</span>
                        </button>
                      ))}
                    </div>
                    <div className="detail-panel" ref={detailRef}>
                      {selected ? (
                        <>
                          <button
                            className="text-button back-list"
                            onClick={() => {
                              setSelectedId(null);
                              window.scrollTo(0, 0);
                            }}
                          >
                            ‹ 返回列表
                          </button>
                          <MistakeDetail
                            key={`${selected.id}-${selected.revision}`}
                            item={selected}
                            busy={!!busy}
                            aiEnabled={data.aiEnabled}
                            onRevise={(problem, work) =>
                              action("更新题目", async () => {
                                await api(
                                  `/mistakes/${selected.id}/text`,
                                  "PUT",
                                  {
                                    problem,
                                    work,
                                    revision: selected.revision,
                                    textConfirmed: true,
                                  },
                                );
                                await refresh();
                                setNotice(
                                  "已更新原记录，请依据新步骤重新归类。",
                                );
                              })
                            }
                            canPractice={!data.activePractice}
                            onPractice={(value) =>
                              startPractice(value, selected.id)
                            }
                            onConfirm={(value, cause, practiceNow) =>
                              action("保存归类", async () => {
                                await api(
                                  "/mistakes/" +
                                    selected.id +
                                    "/classification",
                                  "PUT",
                                  {
                                    revision: selected.revision,
                                    topic: value,
                                    cause,
                                  },
                                );
                                const snapshot = await refresh();
                                if (view === "pending") {
                                  const next = snapshot.mistakes.find(
                                    (m) => !m.confirmed,
                                  );
                                  if (next) setSelectedId(next.id);
                                  else showOverview();
                                } else if (topic && topic !== value) {
                                  setTopic(null);
                                }
                                if (practiceNow) {
                                  try {
                                    await openPractice(value, selected.id);
                                  } catch {
                                    throw new Error(
                                      "归类已保存。练习未能打开，请从知识点概览继续。",
                                    );
                                  }
                                } else
                                  setNotice(
                                    "已保存至「" + topics[value].label + "」。",
                                  );
                              })
                            }
                            onAnalyze={() =>
                              action("AI 分析", async () => {
                                try {
                                  const analyzed = await api<Mistake>(
                                    `/mistakes/${selected.id}/analyze`,
                                    "POST",
                                    {
                                      consent: true,
                                      revision: selected.revision,
                                    },
                                  );
                                  setNotice(
                                    analyzed.analysisSource === "local"
                                      ? "本地验算发现数值不一致，请核对标出的步骤。"
                                      : "请核对模型反馈，再决定是否归类。",
                                  );
                                } finally {
                                  await refresh();
                                }
                              })
                            }
                          />
                        </>
                      ) : (
                        <div className="detail-placeholder">
                          <span>↖</span>
                          <h3>选择一道错题</h3>
                          <p>
                            查看解题步骤和归因证据。
                            <br />
                            不急着给自己贴标签。
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </section>
              )}
              <footer>
                <details>
                  <summary>数据与使用说明</summary>
                  <p>
                    本机记录 {data.metrics.total} 道，含{" "}
                    {data.metrics.sampleCount} 道演示题。复练比例{" "}
                    {percentage(data.metrics.reviewRate)}（已练错题去重 /
                    全部记录）。自动归纳覆盖率{" "}
                    {percentage(data.metrics.aiCoverage)}
                    ，仅统计自行录入。这些不是线上业务指标。
                  </p>
                  <p>
                    仅支持一元一次方程的 4 个知识点、16
                    道练习。按已确认错题数排序，至少 2
                    道视为反复出错。复习间隔为建议，不代表已掌握。不支持图片识别。
                  </p>
                </details>
              </footer>
            </>
          )}
        </div>
      </main>

      {showAdd && (
        <Modal
          title="录入一道错题"
          onClose={() => {
            if (!busy) setShowAdd(false);
          }}
        >
          <form onSubmit={addMistake} className="entry-form">
            <p className="muted">
              先核对原题，避免把识别错误当成学习问题。目前仅支持文字录入，不上传图片。
            </p>
            <label>
              题目
              <textarea
                name="problem"
                required
                minLength={3}
                maxLength={2000}
                placeholder="例如：解方程 3x + 5 = 17。"
              />
            </label>
            <label>
              你的原始解题步骤
              <textarea
                name="work"
                required
                maxLength={2000}
                placeholder="保留当时写错的那一步，便于核对证据。请勿填写姓名、学校等信息。"
              />
            </label>
            <label className="checkbox">
              <input type="checkbox" name="confirmed" required />
              我已核对题干、符号和步骤，且未填写个人敏感信息。
            </label>
            {addError && (
              <div role="alert" className="message error">
                {addError}
              </div>
            )}
            <button className="button primary" disabled={!!busy}>
              保存错题
            </button>
          </form>
        </Modal>
      )}

      {practice && (
        <Modal
          title={`复习 · ${topics[practice.topic].label}`}
          onClose={() => {
            if (!busy) setPractice(null);
          }}
        >
          <div className="practice-content">
            <span className="tag">一次只做一道 · 固定校验题库</span>
            <p className="muted">{practice.reason}</p>
            <h3 className="practice-question">{practice.question}</h3>
            {!practice.result ? (
              <form onSubmit={submitAnswer}>
                {practice.checkpointPrompt && (
                  <label>
                    {practice.checkpointPrompt}
                    <input
                      name="checkpoint"
                      aria-label="方框中的数"
                      placeholder="只填方框中的数"
                      autoComplete="off"
                      required
                      maxLength={40}
                    />
                    <span className="muted">方框和 x 都答对才算本题正确。</span>
                  </label>
                )}
                <label>
                  {practice.checkpointPrompt ? "再求 x 的值" : "你的答案"}
                  <input
                    autoComplete="off"
                    aria-label="你的答案"
                    value={answer}
                    onChange={(event) => setAnswer(event.target.value)}
                    placeholder="例如 5、-2 或 3/2"
                    required
                    maxLength={40}
                  />
                </label>
                <p className="muted">
                  支持整数、小数、分数，也可以写 x=5。不支持计算表达式。
                </p>
                {practiceError && (
                  <div className="message error" role="alert">
                    {practiceError}
                  </div>
                )}
                <div className="button-row">
                  <button className="button primary" disabled={!!busy}>
                    提交答案
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    disabled={!!busy}
                    onClick={() =>
                      action("退出复习", async () => {
                        await api(`/practices/${practice.id}`, "DELETE", {});
                        setPractice(null);
                        await refresh();
                      })
                    }
                  >
                    暂不练习，不计完成
                  </button>
                </div>
              </form>
            ) : (
              <div
                className={`result-card ${practice.result.correct ? "right" : "wrong"}`}
                role="status"
              >
                <h3>
                  {practice.result.checkpoint
                    ? practice.result.correct
                      ? "常数项和 x 都对了！"
                      : practice.result.checkpoint.correct
                        ? "常数项对了，再核对后面的计算。"
                        : practice.result.checkpoint.finalCorrect
                          ? "x 答对了，再核对常数项。"
                          : "先从常数项开始核对。"
                    : practice.result.correct
                      ? "这一步，做对了。"
                      : "还差一步，一起核对。"}
                </h3>
                <p>
                  {practice.result.checkpoint && (
                    <>
                      方框填了 {practice.result.checkpoint.submitted}，应填{" "}
                      {practice.result.checkpoint.answer}。<br />
                    </>
                  )}
                  你填写：{practice.result.submitted}　标准答案：x ={" "}
                  {practice.result.answer}
                </p>
                <p>{practice.result.explanation}</p>
                {currentTopic && (
                  <div className="practice-progress">
                    <strong>
                      {topics[currentTopic.topic].label} · 已练{" "}
                      {currentTopic.attempts} 次，答对 {currentTopic.correct} 次
                    </strong>
                    <Recent values={currentTopic.recent} />
                  </div>
                )}
                <small>
                  建议下次复习：{dateLabel(practice.result.nextReviewAt)}
                  。也可以提前练习。
                </small>
                <div className="button-row">
                  <button
                    className="button primary"
                    onClick={() => {
                      setPractice(null);
                      showOverview();
                    }}
                  >
                    回到知识点概览
                  </button>
                  <button
                    className="button"
                    disabled={!!busy}
                    onClick={() => {
                      const value = practice.topic;
                      setPractice(null);
                      startPractice(value);
                    }}
                  >
                    再练一道
                  </button>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

function MistakeDetail({
  item,
  busy,
  aiEnabled,
  canPractice,
  onPractice,
  onConfirm,
  onRevise,
  onAnalyze,
}: {
  item: Mistake;
  busy: boolean;
  aiEnabled: boolean;
  canPractice: boolean;
  onPractice: (topic: Topic) => void;
  onConfirm: (topic: Topic, cause: Cause, practiceNow: boolean) => void;
  onRevise: (problem: string, work: string) => void;
  onAnalyze: () => void;
}) {
  const [topic, setTopic] = useState<Topic | "">(
    item.topic || item.diagnosis?.topic || "",
  );
  const [cause, setCause] = useState<Cause>(
    item.cause || item.diagnosis?.cause || "uncertain",
  );
  const [consent, setConsent] = useState(false);
  const [editing, setEditing] = useState(false);
  const [adjust, setAdjust] = useState(false);
  const fields = adjust || !(item.topic || item.diagnosis?.topic);
  const evidence = item.diagnosis?.evidence.trim();
  const rows = item.work.split(/\r?\n/);
  const highlight = evidence
    ? rows.findIndex((s) => s.trim() === evidence)
    : -1;
  if (editing)
    return (
      <form
        className="entry-form"
        onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          const problem = String(form.get("problem")).trim(),
            work = String(form.get("work")).trim();
          if (problem === item.problem && work === item.work)
            return setEditing(false);
          onRevise(problem, work);
        }}
      >
        <h3>核对题目与步骤</h3>
        {item.diagnosis?.question && (
          <p className="question-hint">{item.diagnosis.question}</p>
        )}
        <label>
          题目原文
          <textarea
            name="problem"
            required
            minLength={3}
            maxLength={2000}
            defaultValue={item.problem}
          />
        </label>
        <label>
          补充解题步骤
          <textarea
            name="work"
            required
            maxLength={2000}
            defaultValue={item.work}
          />
        </label>
        <p className="muted">修改后旧建议会清除，不会自动发送给模型。</p>
        <label className="checkbox">
          <input type="checkbox" required />
          已核对符号和步骤，不含个人信息
        </label>
        <div className="button-row">
          <button className="button primary" disabled={busy}>
            保存修改
          </button>
          <button
            className="text-button"
            type="button"
            disabled={busy}
            onClick={() => setEditing(false)}
          >
            取消
          </button>
        </div>
      </form>
    );
  return (
    <>
      <div className="detail-heading">
        <span className="tag">
          {item.source === "sample" ? "示例" : "我的错题"} ·{" "}
          {item.confirmed ? "已归类" : "待确认"}
        </span>
        {!item.confirmed && (
          <button
            className="text-button"
            disabled={busy}
            onClick={() => setEditing(true)}
          >
            编辑原题
          </button>
        )}
      </div>
      <h3>{item.problem}</h3>
      <div className="step-title">
        {item.source === "sample" ? "示例步骤" : "我的解题步骤"}
        {highlight >= 0 && <span>建议核对第 {highlight + 1} 行</span>}
      </div>
      <pre className="work-lines">
        {rows.map((line, i) => (
          <span key={i} className={i === highlight ? "flagged" : ""}>
            {line}
            {i < rows.length - 1 ? "\n" : ""}
          </span>
        ))}
      </pre>
      {item.diagnosis && (
        <div className="diagnosis">
          <strong>
            {item.analysisSource === "model"
              ? "AI 分析建议"
              : item.analysisSource === "local"
                ? "本地验算提醒 · 尚未归因"
                : "教学样例的预设建议"}
          </strong>
          <p>{item.diagnosis.explanation}</p>
          {item.confirmed && item.analysisSource === "model" && (
            <p>
              新建议：
              {item.diagnosis.topic
                ? topics[item.diagnosis.topic].label +
                  " · " +
                  causes[item.diagnosis.cause]
                : "暂不归因"}
              。下方已保存的分类未改变，可点“修改分类”调整。
            </p>
          )}
          {item.diagnosis.question && (
            <details>
              <summary>想一想</summary>
              <p>{item.diagnosis.question}</p>
            </details>
          )}
        </div>
      )}
      {item.analysisError && (
        <p role="alert" className="inline-error">
          {item.analysisError}
        </p>
      )}
      {(!item.confirmed || item.source === "sample") && aiEnabled && (
        <details className="ai-details">
          <summary>使用真实模型分析</summary>
          <p>仅向 DeepSeek 发送本题和步骤，可能产生费用。请先去除个人信息。</p>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            同意发送这道题的文本
          </label>
          <button
            className="button"
            disabled={busy || !consent}
            onClick={onAnalyze}
          >
            请求 AI 归因
          </button>
        </details>
      )}
      <div className="classify-form">
        {fields ? (
          <>
            <label>
              练哪一步？
              <select
                aria-label="练哪一步"
                value={topic}
                onChange={(event) => setTopic(event.target.value as Topic | "")}
              >
                <option value="">选择知识点</option>
                {Object.entries(topics).map(([key, value]) => (
                  <option key={key} value={key}>
                    {value.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              哪里出错了？（可选）
              <select
                aria-label="错误表现"
                value={cause}
                onChange={(event) => setCause(event.target.value as Cause)}
              >
                {Object.entries(causes).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            {adjust && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() => {
                  setTopic(item.topic || item.diagnosis?.topic || "");
                  setCause(item.cause || item.diagnosis?.cause || "uncertain");
                  setAdjust(false);
                }}
              >
                取消修改
              </button>
            )}
          </>
        ) : (
          topic && (
            <div className="classification">
              <div>
                <small>知识点</small>
                <strong>{topics[topic].label}</strong>
              </div>
              <div>
                <small>错误表现</small>
                <strong>{causes[cause]}</strong>
              </div>
              <button
                className="text-button"
                disabled={busy}
                onClick={() => setAdjust(true)}
              >
                修改分类
              </button>
            </div>
          )
        )}
        <div className="button-row">
          {item.confirmed && topic && !fields ? (
            <button
              className="button primary"
              disabled={busy || !canPractice}
              onClick={() => onPractice(topic)}
            >
              练一道同类题
            </button>
          ) : (
            <>
              {canPractice && (
                <button
                  className="button primary"
                  disabled={busy || !topic}
                  onClick={() => topic && onConfirm(topic, cause, true)}
                >
                  {item.confirmed ? "保存并练一道" : "确认并练一道"}
                </button>
              )}
              <button
                className={canPractice ? "text-button" : "button primary"}
                disabled={busy || !topic}
                onClick={() => topic && onConfirm(topic, cause, false)}
              >
                {item.confirmed ? "保存修改" : "只保存分类"}
              </button>
            </>
          )}
        </div>
        {!canPractice && (
          <p className="muted">
            有一道题还没做完，请先在页面上方继续或退出练习。
          </p>
        )}
      </div>
    </>
  );
}
