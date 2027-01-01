const faqs = [
  { q: "[QUESTION 1]", a: "[ANSWER 1]" },
  { q: "[QUESTION 2]", a: "[ANSWER 2]" },
  { q: "[QUESTION 3]", a: "[ANSWER 3]" },
  { q: "[QUESTION 4]", a: "[ANSWER 4]" },
  { q: "[QUESTION 5]", a: "[ANSWER 5]" },
];

const css = `
.fq { background:linear-gradient(#f6f6f4,#e4e4e2); padding:80px 20px; color:#0a0a0a; }
.fq * { box-sizing:border-box; margin:0; }
.fq-top { text-align:center; margin-bottom:48px; }
.fq-pill { display:inline-block; padding:6px 14px; background:#fff; border:1px solid #e5e5e5; border-radius:99px; font-size:13px; }
.fq h2 { margin-top:16px; font-size:clamp(34px,4.5vw,56px); font-weight:600; letter-spacing:-0.02em; }
.fq-list { max-width:820px; margin:0 auto; }
.fq-item { margin-bottom:8px; border:1.5px solid transparent; border-radius:24px; background:#ffffff99; }
.fq-item[open] { background:linear-gradient(#fff,#fff) padding-box, linear-gradient(90deg,#e4b5f5,#f5dfa0,#f5b5d0,#9bb5f5) border-box; }
.fq-item summary { display:flex; align-items:center; gap:16px; padding:18px 20px; cursor:pointer; list-style:none; font-size:16px; font-weight:500; border-radius:24px; }
.fq-item summary::-webkit-details-marker { display:none; }
.fq-num { width:28px; height:28px; flex-shrink:0; display:grid; place-items:center; border-radius:8px; background:#f0f0ee; font-size:12px; }
.fq-q { flex:1; }
.fq-icon { width:38px; height:38px; flex-shrink:0; display:grid; place-items:center; border-radius:50%; background:#0a0a0a; color:#fff; font-size:22px; line-height:1; transition:transform .2s; }
.fq-item[open] .fq-icon { background:#fff; color:#0a0a0a; border:1px solid #ddd; transform:rotate(45deg); }
.fq-a { padding:0 72px 24px 64px; font-size:14px; line-height:1.7; color:#5f6368; white-space:pre-line; }
.fq-more { margin-top:32px; text-align:center; font-size:14px; color:#5f6368; }
.fq-more a { display:block; margin-top:8px; font-weight:600; color:#0a0a0a; text-decoration:underline; }
@media (max-width:600px) {
  .fq-a { padding:0 20px 20px; }
}
`;

export default function Faq() {
  return (
    <section className="fq">
      <style>{css}</style>
      <div className="fq-top">
        <span className="fq-pill">FAQs</span>
        <h2>Common Questions</h2>
      </div>
      <div className="fq-list">
        {faqs.map((f, i) => (
          <details className="fq-item" name="faq" key={i} open={i === 0 ? true : undefined}>
            <summary>
              <span className="fq-num">{i + 1}</span>
              <span className="fq-q">{f.q}</span>
              <span className="fq-icon" aria-hidden="true">+</span>
            </summary>
            <p className="fq-a">{f.a}</p>
          </details>
        ))}
      </div>
      <p className="fq-more">
        Have any other questions?
        <a href="/contact">Contact Us</a>
      </p>
    </section>
  );
}
