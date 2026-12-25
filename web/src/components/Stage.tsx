import { useState, type ReactNode } from 'react'
import { Scene, type SceneState } from './Aperture'
import { Brand, Preferences } from './Shell'

/** The two-column scene shared by sign-in, recovery, consent and sign-out. */
export function Stage({
  title,
  lead,
  scene,
  children,
}: {
  title: ReactNode
  lead: ReactNode
  scene: SceneState
  children: ReactNode
}) {
  const [attentive, setAttentive] = useState(false)
  return (
    <div className="relative isolate flex min-h-dvh flex-col overflow-x-clip">
      <div className="absolute inset-0 -z-10">
        <Scene state={scene === 'idle' && attentive ? 'attentive' : scene} />
      </div>
      <header className="flex items-center justify-between gap-3 px-4 py-3 sm:px-8 lg:px-12 lg:py-6">
        <Brand />
        <Preferences />
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto grid w-full max-w-md flex-1 content-start gap-7 px-4 pt-4 pb-52 sm:pt-10 lg:max-w-none lg:grid-cols-[minmax(0,1fr)_minmax(24rem,28rem)] lg:gap-16 lg:px-12 lg:pt-6 lg:pb-16 xl:pr-[9vw]"
      >
        <div className="lg:max-w-[46rem]">
          <h1 className="text-[clamp(2.75rem,12vw,3.75rem)] leading-[0.98] tracking-[-0.015em] lg:text-[clamp(4.5rem,7vw,7rem)] lg:leading-[0.92]">
            {title}
          </h1>
          <p className="mt-4 max-w-[34ch] text-base text-muted lg:mt-6 lg:text-lg">{lead}</p>
        </div>
        <section
          className="panel lit self-start p-5 sm:p-7 lg:mt-[8vh]"
          onFocus={() => setAttentive(true)}
          onBlur={() => setAttentive(false)}
        >
          {children}
        </section>
      </main>
    </div>
  )
}
