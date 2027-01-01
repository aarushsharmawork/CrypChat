// Decorative contours only. The drawing pad never feeds into this artwork.
function Print() {
  return (
    <svg className="print" viewBox="0 0 530 470" aria-hidden="true">
      <defs>
        <linearGradient id="ridge" x1="0" y1="0" x2="0.9" y2="1">
          <stop stopColor="var(--wave-start, #dcff99)" />
          <stop offset=".55" stopColor="var(--wave-mid, #71eed0)" />
          <stop offset="1" stopColor="var(--wave-end, #299d96)" />
        </linearGradient>
      </defs>
      <g
        fill="none"
        stroke="url(#ridge)"
        strokeWidth="2.1"
        strokeLinecap="round"
        transform="rotate(-27 265 235)"
      >
        {Array.from({ length: 34 }, (_, i) => {
          const f = (i + 1) / 34;
          const points = Array.from({ length: 181 }, (_, j) => {
            const t = (j * Math.PI) / 90;
            const r =
              1 +
              0.09 * Math.sin(3 * t + f * 3) +
              0.055 * Math.cos(4 * t - f * 5) +
              0.035 * Math.sin(2 * t - 1);
            return [
              265 + 24 * (1 - f) + f * 163 * r * Math.cos(t),
              235 + f * 211 * r * Math.sin(t),
            ];
          });
          return (
            <polyline
              key={i}
              points={points
                .map(([x, y]) => x.toFixed(1) + "," + y.toFixed(1))
                .join(" ")}
              pathLength="1000"
              strokeDasharray={i < 4 ? "none" : "380 15 204 9 290 10 92"}
              strokeDashoffset={i * 8}
            />
          );
        })}
      </g>
      {[
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].map(([x, y]) => (
        <path
          key={x + ":" + y}
          d={
            "M" +
            (265 + 210 * x) +
            " " +
            (235 + 182 * y) +
            "v" +
            20 * y +
            "h" +
            -20 * x
          }
          stroke="var(--wave-frame, #b3e7ca)"
          opacity=".54"
          fill="none"
        />
      ))}
    </svg>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <svg
        width="36"
        height="36"
        viewBox="0 0 40 40"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M4 19C4 8 12 3 21 3c10 0 16 7 16 16s-7 16-16 16c-3 0-6-.5-8-1.4L3 37l3-10Q4 24 4 19"
          fill="currentColor"
        />
        <path
          d="M14 20v-3a6 6 0 0 1 12 0v3M12 19h16v6a3 3 0 0 1-3 3H15a3 3 0 0 1-3-3z"
          fill="none"
          stroke="var(--navy, #102e2a)"
          strokeWidth="2.6"
          strokeLinejoin="round"
        />
        <path
          d="M20 23v1"
          stroke="var(--navy, #102e2a)"
          strokeLinecap="round"
          strokeWidth="2.6"
        />
      </svg>
      CrypChat
    </div>
  );
}

export function Hero() {
  return (
    <div className="hero">
      <Brand />
      <Print />
      <div className="heroText">
        <div>
          Privacy starts
          <br />
          with <em>you.</em>
        </div>
        <p>
          Draw once to create your key. Use your key and password to return.
        </p>
      </div>
    </div>
  );
}
