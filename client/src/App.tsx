import { Route, Routes } from "react-router-dom"
import { Layout } from "@/components/Layout"
import { RequireAuth } from "@/components/RequireAuth"
import { About } from "@/pages/About"
import { Account } from "@/pages/Account"
import { Contact } from "@/pages/Contact"
import { CourseQuizzes } from "@/pages/CourseQuizzes"
import { Leaderboard } from "@/pages/Leaderboard"
import { PublicQuiz } from "@/pages/PublicQuiz"
import { Quiz } from "@/pages/Quiz"
import { Cart } from "@/pages/Cart"
import { Home } from "@/pages/Home"
import { Resources } from "@/pages/Resources"

function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="/resources" element={<Resources />} />
        <Route path="/about" element={<About />} />
        <Route path="/contact" element={<Contact />} />
        <Route
          path="/cart"
          element={
            <RequireAuth>
              <Cart />
            </RequireAuth>
          }
        />
        {/* The only route that genuinely needs a session. RequireAuth keeps
            the URL, renders nothing while Clerk restores the session, and
            swaps its prompt for the page once signed in — Account keeps its
            own signed-out branch as defence in depth. Every route above
            stays public. */}
        <Route
          path="/account"
          element={
            <RequireAuth>
              <Account />
            </RequireAuth>
          }
        />
        <Route path="/course-quizzes/:courseId" element={<RequireAuth><CourseQuizzes /></RequireAuth>} />
        <Route path="/public-quiz" element={<RequireAuth><PublicQuiz /></RequireAuth>} />
        <Route path="/quiz/:quizId" element={<RequireAuth><Quiz /></RequireAuth>} />
        <Route path="/leaderboard" element={<RequireAuth><Leaderboard /></RequireAuth>} />
      </Route>
    </Routes>
  )
}

export default App
