import type { Feedback } from "@/lib/feedback";

const css = `
.st { background:#f6f6f4; padding:80px 0; overflow:hidden; color:#0a0a0a; }
.st * { box-sizing:border-box; margin:0; }
.st-head { max-width:1280px; margin:0 auto 48px; padding:0 24px; display:flex; justify-content:space-between; align-items:flex-end; gap:32px; }
.st-pill { display:inline-block; padding:6px 14px; background:#fff; border:1px solid #e5e5e5; border-radius:99px; font-size:13px; }
.st h2 { margin-top:24px; font-size:clamp(34px,4.5vw,60px); font-weight:700; line-height:1.1; letter-spacing:-0.02em; }
.st-side { max-width:360px; font-size:16px; line-height:1.6; color:#6b6b6b; }
.st-side b { display:block; margin-top:12px !important; color:#0a0a0a; }
.st-row { overflow:hidden; padding:8px 0; -webkit-mask-image:linear-gradient(90deg,transparent,#000 12%,#000 88%,transparent); mask-image:linear-gradient(90deg,transparent,#000 12%,#000 88%,transparent); }
.st-track { display:flex; width:max-content; animation:st-move linear infinite; }
.st-row:hover .st-track { animation-play-state:paused; }
.st-card { width:340px; flex-shrink:0; margin-right:16px; padding:24px; background:#fff; border:1px solid #ececea; border-radius:20px; box-shadow:0 8px 24px rgba(0,0,0,.05); }
.st-user { display:flex; align-items:center; gap:12px; }
.st-avatar { width:42px; height:42px; border-radius:50%; background:#e9e9e7; display:grid; place-items:center; font-weight:600; color:#666; }
.st-name { font-weight:600; font-size:15px; }
.st-state { font-size:13px; color:#777; }
.st-stars { margin-top:16px !important; color:#f2c562; letter-spacing:2px; }
.st-text { margin-top:12px !important; font-size:15px; line-height:1.6; color:#333; overflow-wrap:anywhere; }
@keyframes st-move { to { transform:translateX(-50%); } }
@media (max-width:700px) {
  .st-head { flex-direction:column; align-items:flex-start; }
  .st-card { width:280px; }
}
@media (prefers-reduced-motion:reduce) {
  .st-track { animation:none !important; }
  .st-row { overflow-x:auto; }
}
.st { padding:48px 0; }
.st-head { margin-bottom:28px; }
.st h2 { margin-top:16px; font-size:clamp(30px,3.2vw,44px); }
.st-row { padding:6px 0; }
.st-card { width:300px; padding:18px; border-radius:16px; }
.st-avatar { width:36px; height:36px; }
.st-stars { margin-top:12px !important; font-size:13px; }
.st-text { margin-top:8px !important; font-size:14px; line-height:1.5; height:21px; display:-webkit-box; -webkit-line-clamp:1; -webkit-box-orient:vertical; overflow:hidden; }
@media (max-width:700px) {
  .st-card { width:260px; }
}
`;

function row(items: Feedback[], reverse: boolean) {
  if (!items.length) return null;
  const length = Math.max(6, items.length);
  const half = Array.from({ length }, (_, i) => items[i % items.length]);
  return (
    <div className="st-row">
      <div className="st-track" style={{ animationDuration: `${length * 8}s`, animationDirection: reverse ? "reverse" : "normal" }}>
        {[...half, ...half].map((r, i) => (
          <article className="st-card" key={i} aria-hidden={i >= items.length}>
            <div className="st-user">
              <span className="st-avatar">{r.name.charAt(0).toUpperCase()}</span>
              <div>
                <p className="st-name">{r.name}</p>
                <p className="st-state">{r.location ?? r.college ?? "Physiotherapy student"}</p>
              </div>
            </div>
            <p className="st-stars">{"★".repeat(5)}</p>
            <p className="st-text">“{r.quote}”</p>
          </article>
        ))}
      </div>
    </div>
  );
}

export function TestimonialCarousel({ feedbacks }: { feedbacks: Feedback[] }) {
  const reviews = feedbacks;
  return (
    <section className="st">
      <style>{css}</style>
      <div className="st-head">
        <div>
          <span className="st-pill">Testimonials</span>
          <h2>What Our Students Say</h2>
        </div>
        <div className="st-side">
          <p>Real feedback from students who attended our sessions.</p>
          <b>4.8/5 average rating</b>
        </div>
      </div>
      {row(reviews.filter((_, i) => i % 2 === 0), false)}
      {row(reviews.filter((_, i) => i % 2 === 1), true)}
    </section>
  );
}
