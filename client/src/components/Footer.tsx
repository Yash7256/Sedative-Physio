import { Link } from "react-router-dom"

export function Footer() {
  return (
    <footer className="relative overflow-hidden bg-[#0b0b0c] text-[#ececec]">
      {/* Watermark — sits in flow at the top, pushes content below */}
      <p
        aria-hidden
        className="pointer-events-none w-full select-none whitespace-nowrap text-center text-[clamp(3.25rem,13vw,12rem)] font-bold leading-none tracking-tight text-white/10 pt-[clamp(1rem,3vw,3rem)] lg:text-[clamp(3.25rem,9vw,8rem)] lg:pt-[clamp(1rem,2vw,2rem)]"
      >
        Sedative Physio
      </p>

      {/* Footer content */}
      <div className="px-5 pb-12 pt-6 sm:px-10 sm:pb-16 sm:pt-8 lg:px-[52px] lg:pb-12">
        <div className="mx-auto max-w-[1120px]">
          <div className="grid grid-cols-2 gap-x-6 gap-y-7 border-b border-white/15 pb-8 sm:gap-x-8 sm:gap-y-8 md:grid-cols-[1.6fr_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] md:pb-10 lg:gap-y-8">
            <div className="col-span-2 md:col-span-1">
              <p className="font-display text-2xl font-bold tracking-[-.05em] lg:text-2xl">
                Sedative Physio
              </p>
              <p className="mt-4 max-w-sm text-[13px] leading-relaxed text-[#a8a8a8] lg:mt-5 lg:text-[15px]">
                India's learning platform for ambitious physiotherapy students.
              </p>
            </div>
            <div>
              <p className="text-[12px] font-medium lg:text-[13px]">Resources</p>
              <div className="mt-3.5 grid gap-1.5 text-[13px] text-[#a8a8a8] lg:mt-5 lg:gap-2 lg:text-sm">
                <span>Courses</span>
                <span>3D anatomy models</span>
                <span>Journal</span>
                <span>Podcast</span>
              </div>
            </div>
            <div>
              <p className="text-[12px] font-medium lg:text-[13px]">Company</p>
              <div className="mt-3.5 grid gap-1.5 text-[13px] text-[#a8a8a8] lg:mt-5 lg:gap-2 lg:text-sm">
                <span>About</span>
                <span>Contact</span>
              </div>
            </div>
            <div className="col-span-2 md:col-span-1">
              <p className="text-[12px] font-medium lg:text-[13px]">Questions?</p>
              <Link to="/contact" className="mt-3.5 inline-block text-[13px] text-[#a8a8a8] transition-colors hover:text-white focus-visible:underline lg:mt-5 lg:text-sm">
                Get in touch
              </Link>
            </div>
          </div>
          <p className="pt-5 text-xs text-[#898989] lg:pt-6 lg:text-sm">
            © {new Date().getFullYear()} Sedative Physio. All rights reserved.
          </p>
        </div>
      </div>
    </footer>
  )
}
