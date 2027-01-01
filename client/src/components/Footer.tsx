export function Footer() {
  return (
    <footer className="sf">
      <div className="sf-panel">
        <div className="sf-card">
          <div className="sf-top">
            <div>
              <p className="sf-brand">Sedative Physio</p>
              <p className="sf-desc">India's learning platform for ambitious physiotherapy students.</p>
            </div>
            <div className="sf-cols">
              <div>
                <p className="sf-head">Resources</p>
                <a href="#">Courses</a>
                <a href="#">3D anatomy models</a>
                <a href="#">Journal</a>
                <a href="#">Podcast</a>
              </div>
              <div>
                <p className="sf-head">Company</p>
                <a href="#">About</a>
                <a href="#">Contact</a>
              </div>
              <div>
                <p className="sf-head">Questions?</p>
                <a href="/contact">Get in touch</a>
              </div>
            </div>
          </div>
          <p className="sf-copy">© {new Date().getFullYear()} Sedative Physio. All rights reserved.</p>
        </div>
        <svg className="sf-mark" viewBox="0 0 1000 110" aria-hidden="true">
          <defs>
            <linearGradient id="sfFade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#dcdce0"/>
              <stop offset="1" stopColor="#dcdce0" stopOpacity="0.15"/>
            </linearGradient>
          </defs>
          <text x="0" y="140" textLength="1000" lengthAdjust="spacingAndGlyphs"
            fontSize="150" fontWeight="700" fill="url(#sfFade)">Sedative Physio</text>
        </svg>
      </div>
    </footer>
  )
}
