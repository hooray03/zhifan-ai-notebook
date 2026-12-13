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
  const repeated = sortedTopics.filter((t) => t.count >= 2).length;

  async function importSamples() {
    await action("导入样例", async () => {
      const snapshot = await api<Snapshot>("/samples/import", "POST", {});
      setData(snapshot);
      setView("pending");
      setTopic(null);
      setSelectedId(
        snapshot.mistakes.find((m) => m.sampleId === "sign-a")?.id || null,
      );
      setNotice(
        "已导入 6 道标注样例。样例建议不是实时 AI 输出，请逐条确认或修改。重复导入不会增加记录。",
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
      setNotice(
        "题目已保存。你可以人工归类；配置模型后，也可以单独授权 AI 分析。",
      );
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "保存失败，请重试。");
    } finally {
      setBusy("");
    }
  }
  function chooseTopic(value: Topic) {
    setTopic(value);
    setView("overview");
    setSelectedId(null);
  }
  async function startPractice(value: Topic) {
    await action("准备复习", async () => {
      const result = await api<Practice>("/practices", "POST", {
        topic: value,
      });
      setPractice(result);
      setAnswer("");
      setPracticeError("");
      await refresh();
    });
  }
  async function submitAnswer(event: FormEvent) {
    event.preventDefault();
    if (!practice || busy) return;
    setPracticeError("");
    setBusy("检查答案");
    try {
      const result = await api<Practice>(
        `/practices/${practice.id}/answer`,
        "POST",
        { answer },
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

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#main">
          <span className="brand-symbol">返</span>
          <span>
            知返<small>把错题，变成下一步。</small>
          </span>
        </a>
        <div className="workspace-label">我的学习工作台</div>
        <nav aria-label="主导航">
          <button
            className={view === "overview" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setView("overview");
              setTopic(null);
              setSelectedId(null);
            }}
          >
            <span>◫</span>知识点概览
          </button>
          <button
            className={view === "all" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setView("all");
              setTopic(null);
              setSelectedId(null);
            }}
          >
            <span>≡</span>全部错题<b>{data?.metrics.total || 0}</b>
          </button>
          <button
            className={view === "pending" ? "nav-item active" : "nav-item"}
            onClick={() => {
              setView("pending");
              setTopic(null);
              setSelectedId(null);
            }}
          >
            <span>◎</span>待确认归类<b>{data?.metrics.pending || 0}</b>
          </button>
        </nav>
        <div className="scope-card">
          <span className="eyebrow">这一版，先做好一件事</span>
          <h3>一元一次方程</h3>
          <p>
            找出反复卡住的步骤，
            <br />
            自己决定从哪里重新开始。
          </p>
          <div className="mini-line" />
        </div>
        <div className="sidebar-bottom">
          <span className={`status-dot ${data?.aiEnabled ? "online" : ""}`} />
          <span>
            {data?.aiEnabled
              ? "模型已配置 · 需实际验证"
              : "离线验证 · 非实时 AI"}
          </span>
          <small>本机单用户版本 · v0.1</small>
        </div>
      </aside>

      <main id="main">
        <header className="topbar">
          <span>学习 / 错题本</span>
          <div>
            <a href="/api/export" download>
              导出记录
            </a>
            <span className="avatar">我</span>
          </div>
        </header>
        <div className="main-content">
          <section className="page-heading">
            <div>
              <span className="eyebrow">
                LESS COLLECTING, MORE UNDERSTANDING
              </span>
              <h1>
                {view === "pending"
                  ? "先核对，再归纳。"
                  : view === "all"
                    ? "每道错题，都有下一步。"
                    : "不是再做一遍，是弄懂一点。"}
              </h1>
              <p>先看哪些知识点反复出错，再选择今天想练的那一个。</p>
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
              <section className="stats" aria-label="本地数据统计">
                <div>
                  <span>已保存错题</span>
                  <strong>
                    {data.metrics.total}
                    <small> 道</small>
                  </strong>
                  <p>含 {data.metrics.sampleCount} 道演示样例</p>
                </div>
                <div>
                  <span>反复出错的知识点</span>
                  <strong>
                    {repeated}
                    <small> 个</small>
                  </strong>
                  <p>至少 2 道已确认错题</p>
                </div>
                <div>
                  <span>已完成针对性复习</span>
                  <strong>
                    {data.metrics.reviewed}
                    <small> 道关联错题</small>
                  </strong>
                  <p>按关联错题去重，不按点击计数</p>
                </div>
                <div>
                  <span>本地题目复练比例</span>
                  <strong>{percentage(data.metrics.reviewRate)}</strong>
                  <p>
                    {data.metrics.reviewed} / {data.metrics.total}
                    ，不是线上业务效果
                  </p>
                </div>
              </section>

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

              {view === "overview" && (
                <>
                  <div className="section-heading">
                    <div>
                      <h2>
                        从知识点，看见共性 <span className="tag">你来选择</span>
                      </h2>
                      <p>
                        按已确认错题数排序。错题多不代表能力差，也可能只是练得更多。
                      </p>
                    </div>
                    {topic && (
                      <button
                        className="text-button"
                        onClick={() => setTopic(null)}
                      >
                        清除筛选
                      </button>
                    )}
                  </div>
                  <section className="topic-grid" aria-label="知识点概览">
                    {sortedTopics.map((item, i) => (
                      <article
                        key={item.topic}
                        className={`topic-card ${topic === item.topic ? "selected" : ""}`}
                        style={{ animationDelay: `${i * 60}ms` }}
                      >
                        <div className="card-top">
                          <span className="topic-number">
                            0{topics[item.topic].order}
                          </span>
                          <span
                            className={item.count >= 2 ? "tag warm" : "tag"}
                          >
                            {item.count >= 2
                              ? "重复出现"
                              : item.count
                                ? "可以开始"
                                : "暂无已确认错题"}
                          </span>
                        </div>
                        <h3>
                          <button
                            className="title-button"
                            onClick={() => chooseTopic(item.topic)}
                          >
                            {topics[item.topic].label}
                          </button>
                        </h3>
                        <p>{topics[item.topic].note}</p>
                        <div className="topic-count">
                          <strong>{item.count}</strong>
                          <span>道已确认错题</span>
                          <div className="count-bars" aria-hidden="true">
                            {[0, 1, 2, 3, 4, 5].map((n) => (
                              <i
                                key={n}
                                className={n < item.count ? "filled" : ""}
                              />
                            ))}
                          </div>
                        </div>
                        <div className="cause-line">
                          {Object.entries(item.causes)
                            .map(
                              ([cause, count]) =>
                                `${causes[cause as Cause]} ${count}`,
                            )
                            .join(" · ") || "先核对题干和解题步骤，再归类。"}
                        </div>
                        <div className="review-state">
                          {item.attempts
                            ? `已练 ${item.attempts} 次，答对 ${item.correct} 次`
                            : "尚无复习证据，不判断掌握度"}
                          {item.nextReviewAt && (
                            <small>
                              建议再练：{dateLabel(item.nextReviewAt)}（可提前）
                            </small>
                          )}
                        </div>
                        <button
                          className="button topic-action"
                          disabled={!!busy || !item.count}
                          onClick={() => startPractice(item.topic)}
                        >
                          练这个知识点 <span>↗</span>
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
                    <span className="eyebrow">从一个具体错误开始</span>
                    <h2>还没有错题？先走一遍完整流程。</h2>
                    <p>
                      导入 6
                      道教学样例，核对错因，再选一个知识点做一道练习。无需密钥。样例不会冒充真实
                      AI 分析。
                    </p>
                    <button
                      className="button primary"
                      disabled={!!busy}
                      onClick={importSamples}
                    >
                      导入演示样例
                    </button>
                  </div>
                </section>
              )}

              <section className="notebook-section">
                <div className="section-heading">
                  <div>
                    <h2>
                      {view === "pending"
                        ? "这些归类，还需要你的判断"
                        : topic
                          ? topics[topic].label
                          : "错题与归因"}{" "}
                      <span className="count-label">{filtered.length}</span>
                    </h2>
                    <p>
                      建议只是起点。你可以确认，也可以改成更符合实际的归类。
                    </p>
                  </div>
                  {data.metrics.total > 0 && (
                    <button
                      className="text-button"
                      disabled={!!busy}
                      onClick={importSamples}
                    >
                      补充演示样例
                    </button>
                  )}
                </div>
                <div className="notebook-layout">
                  <div className="mistake-list">
                    {!filtered.length && (
                      <div className="list-empty">
                        这里暂时没有记录。
                        {data.metrics.pending > 0
                          ? "先去“待确认归类”核对题目。"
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
                          <strong>{item.problem}</strong>
                          <small>
                            {item.confirmed && item.topic
                              ? `${topics[item.topic].label} · ${causes[item.cause!]}`
                              : "待确认：不直接进入知识点统计"}
                          </small>
                          <span className="source-label">
                            {item.source === "sample" ? "教学样例" : "自行录入"}{" "}
                            ·{" "}
                            {item.analysisSource === "model"
                              ? "模型建议"
                              : item.analysisSource === "curated"
                                ? "预设标注，非实时 AI"
                                : "尚无模型分析"}
                          </span>
                        </span>
                        <span>↗</span>
                      </button>
                    ))}
                  </div>
                  <div className="detail-panel">
                    {selected ? (
                      <MistakeDetail
                        key={`${selected.id}-${selected.revision}`}
                        item={selected}
                        busy={!!busy}
                        aiEnabled={data.aiEnabled}
                        onConfirm={(value, cause) =>
                          action("保存归类", async () => {
                            await api(
                              `/mistakes/${selected.id}/classification`,
                              "PUT",
                              {
                                revision: selected.revision,
                                topic: value,
                                cause,
                              },
                            );
                            await refresh();
                            setNotice(
                              "归类已保存。知识点统计已更新；你可以随时再次修改。",
                            );
                          })
                        }
                        onAnalyze={() =>
                          action("AI 分析", async () => {
                            try {
                              await api(
                                `/mistakes/${selected.id}/analyze`,
                                "POST",
                                { consent: true, revision: selected.revision },
                              );
                            } finally {
                              await refresh();
                            }
                            setNotice(
                              "模型给出了建议。请核对引用证据，并亲自确认归类。",
                            );
                          })
                        }
                      />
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
              <footer>
                <span>知返 · 小范围验证版</span>
                <p>
                  目前只覆盖一元一次方程的 4 个知识点、12 道复习题。不提供真实
                  OCR，不把本地演示数据当作业务提升。
                </p>
                <span>
                  自动归纳覆盖率（仅自行录入）{" "}
                  {percentage(data.metrics.aiCoverage)} ·{" "}
                  {data.metrics.aiAnalyzed} /{" "}
                  {data.metrics.total - data.metrics.sampleCount}
                </span>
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
                <label>
                  你的答案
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
                  {practice.result.correct
                    ? "这一步，做对了。"
                    : "还差一步，一起核对。"}
                </h3>
                <p>
                  你填写：{practice.result.submitted}　标准答案：x ={" "}
                  {practice.result.answer}
                </p>
                <p>{practice.result.explanation}</p>
                <small>
                  建议下次复习：{dateLabel(practice.result.nextReviewAt)}
                  。这是待验证的间隔规则，不是掌握度测量。
                </small>
                <button
                  className="button primary"
                  onClick={() => setPractice(null)}
                >
                  回到知识点概览
                </button>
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
  onConfirm,
  onAnalyze,
}: {
  item: Mistake;
  busy: boolean;
  aiEnabled: boolean;
  onConfirm: (topic: Topic, cause: Cause) => void;
  onAnalyze: () => void;
}) {
  const [topic, setTopic] = useState<Topic | "">(
    item.topic || item.diagnosis?.topic || "",
  );
  const [cause, setCause] = useState<Cause>(
    item.cause || item.diagnosis?.cause || "uncertain",
  );
  const [consent, setConsent] = useState(false);
  return (
    <>
      <div className="detail-heading">
        <span className="eyebrow">先看证据，再做判断</span>
        <span className="tag">
          {item.confirmed ? "已确认，可纠正" : "等待你确认"}
        </span>
      </div>
      <h3>{item.problem}</h3>
      <label>原始解题步骤</label>
      <pre>{item.work}</pre>
      {item.diagnosis ? (
        <div className="diagnosis">
          <strong>
            {item.analysisSource === "model"
              ? "AI 提出的假设"
              : "教学样例的预设建议"}
          </strong>
          {item.diagnosis.evidence && (
            <blockquote>“{item.diagnosis.evidence}”</blockquote>
          )}
          <p>{item.diagnosis.explanation}</p>
          {item.diagnosis.question && (
            <p className="question-hint">想一想：{item.diagnosis.question}</p>
          )}
          {item.analysisMs !== null && (
            <small>
              本次端到端请求耗时 {(item.analysisMs / 1000).toFixed(2)}{" "}
              秒，不是平均延迟。
            </small>
          )}
        </div>
      ) : (
        <div className="diagnosis">
          <strong>还没有 AI 归因</strong>
          <p>
            你可以先人工归类。没有模型密钥时，系统不会用固定句子伪装 AI 分析。
          </p>
        </div>
      )}
      {item.analysisError && (
        <p className="inline-error" role="alert">
          {item.analysisError}
        </p>
      )}
      <div className="classify-form">
        <label>
          确认知识点
          <select
            aria-label="确认知识点"
            value={topic}
            onChange={(event) => setTopic(event.target.value as Topic)}
          >
            <option value="">证据不足，先不归类</option>
            {Object.entries(topics).map(([key, value]) => (
              <option key={key} value={key}>
                {value.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          这次错误更接近
          <select
            aria-label="这次错误更接近"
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
        <p className="muted">
          不确定错因时可以保留“证据不足”。没有知识点证据则先不确认，不为凑覆盖率强行分类。
        </p>
        <button
          className="button primary"
          disabled={busy || !topic}
          onClick={() => topic && onConfirm(topic, cause)}
        >
          {item.confirmed ? "保存我的修改" : "确认归类"}
        </button>
      </div>
      {!item.confirmed && (
        <details className="ai-details">
          <summary>使用真实模型分析</summary>
          <p>
            仅把这道题的题干和步骤发送至
            DeepSeek；不要包含姓名、学校等个人信息。模型可能判断错误，结果仍需你确认。
          </p>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={consent}
              onChange={(event) => setConsent(event.target.checked)}
            />
            同意发送这道题的文本
          </label>
          <button
            className="button"
            disabled={busy || !aiEnabled || !consent}
            onClick={onAnalyze}
          >
            请求 AI 归因
          </button>
          {!aiEnabled && (
            <p className="muted">未配置密钥。请参阅 README，配置后重启后端。</p>
          )}
        </details>
      )}
    </>
  );
}
