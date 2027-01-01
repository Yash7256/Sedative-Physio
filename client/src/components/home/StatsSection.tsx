const stats = [
  { value: "4,000+", label: "Students" },
  { value: "1,800+", label: "Paid Learners" },
  { value: "15+", label: "Webinars Conducted" },
  { value: "3 Lakh+", label: "YouTube Views" },
  { value: "15K+", label: "Minutes of Content on YouTube" },
];

const css = `
.os { background:#0b0b0b; padding:48px 24px; color:#ededed; }
.os * { box-sizing:border-box; margin:0; }
.os-box { max-width:1200px; margin:0 auto; padding:48px 56px; background:#141414; border:1px solid #222; border-radius:24px; display:grid; grid-template-columns:1.4fr repeat(4,1fr); gap:32px; align-items:center; }
.os h2 { font-size:32px; font-weight:700; letter-spacing:-0.02em; }
.os-sub { margin-top:12px !important; max-width:240px; font-size:14px; line-height:1.6; color:#a1a1aa; }
.os-value { font-size:34px; font-weight:700; color:#fff; }
.os-label { margin-top:12px !important; font-size:14px; color:#a1a1aa; }
@media (max-width:900px) {
  .os-box { grid-template-columns:1fr 1fr; padding:32px 24px; }
  .os-intro { grid-column:1 / -1; }
}
.os-box { grid-template-columns:repeat(5,1fr); }
.os-intro { grid-column:1 / -1; }
.os-sub { max-width:none; }
@media (max-width:900px) {
  .os-box { grid-template-columns:1fr 1fr; }
}
`;

export default function Stats() {
  return (
    <section className="os">
      <style>{css}</style>
      <div className="os-box">
        <div className="os-intro">
          <h2>What we achieved in just 1 year.</h2>
        </div>
        {stats.map((s) => (
          <div key={s.label}>
            <p className="os-value">{s.value}</p>
            <p className="os-label">{s.label}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
