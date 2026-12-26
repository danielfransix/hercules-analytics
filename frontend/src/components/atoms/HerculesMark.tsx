import { useId, type CSSProperties } from "react";

// The app mark from the Lunagraph designs (components/HerculesAnalyticsMark.tsx): keep the two in sync.
export function HerculesMark({ style }: { style?: CSSProperties }) {
  const id = useId();
  return (
    <span aria-hidden="true" style={{
      width: 34,
      height: 34,
      display: "grid",
      placeItems: "center",
      flexShrink: 0,
      borderRadius: 9,
      background: "radial-gradient(ellipse at 22% 13%, #5c9bff 0%, transparent 72%), linear-gradient(148deg, #2865dd 26%, #163ba9 68%, #102577 100%)",
      boxShadow: "0 2px 5px #13295f32, inset 0 -1px 0 #08195980, inset 0 1px 0 #bfd7ff80",
      ...style,
    }}>
      <svg style={{ width: "87.5%", height: "87.5%", display: "block", filter: "drop-shadow(0 1px 1px #08174e70)" }} xmlns="http://www.w3.org/2000/svg" viewBox="4 68 246 242" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}-crest`} x1="0" x2="0.86" y1="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="32%" stopColor="#f4faff" />
            <stop offset="72%" stopColor="#d5e7ff" />
            <stop offset="100%" stopColor="#a5c6f9" />
          </linearGradient>
          <linearGradient id={`${id}-fold`} x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stopColor="#dcecff" />
            <stop offset="56%" stopColor="#a7c7f8" />
            <stop offset="100%" stopColor="#6b96dc" />
          </linearGradient>
          <linearGradient id={`${id}-shell`} x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="41%" stopColor="#f1f7ff" />
            <stop offset="76%" stopColor="#d2e2ff" />
            <stop offset="100%" stopColor="#adc8f4" />
          </linearGradient>
          <linearGradient id={`${id}-neck`} x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stopColor="#c8ddff" />
            <stop offset="100%" stopColor="#769bdf" />
          </linearGradient>
          <linearGradient id={`${id}-guard`} x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="29%" stopColor="#e9f2ff" />
            <stop offset="70%" stopColor="#c3d9fd" />
            <stop offset="100%" stopColor="#9bbaf0" />
          </linearGradient>
          <linearGradient id={`${id}-edge`} x1="0" x2="1" y1="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="60%" stopColor="#f9fbff" />
            <stop offset="100%" stopColor="#dae9ff" />
          </linearGradient>
        </defs>
        <g>
          <path d="M20 245L62 209L89 224L131 178L169 179L228 123" fill="none" stroke="#83b9ff" strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" />
          <path d="M20 265L62 247L95 251L143 231L178 237L228 197" fill="none" stroke="#649aed" strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" />
        </g>
        <path d="M51 202C44 164 59 126 87 103C110 85 139 77 168 82L165 94L173 82C182 84 193 86 201 89Q203 90 201 93L180 118L172 134C152 124 132 123 115 132C98 141 87 156 80 169C68 180 58 192 53 203Q52 205 51 202Z" fill={`url(#${id}-crest)`} transform="matrix(0.84 0 0 0.84 17 18.4)" />
        <path d="M51 202C60 177 84 144 116 127C138 115 158 115 179 122L172 134C152 124 132 123 115 132C98 141 87 156 80 169C68 180 58 192 53 203Q52 205 51 202Z" fill={`url(#${id}-fold)`} transform="matrix(0.84 0 0 0.84 17 18.4)" />
        <path d="M52 199C67 162 87 139 115 123C138 111 158 111 181 116L178 121C155 115 137 116 116 127C82 145 66 172 52 199Z" fill={`url(#${id}-edge)`} transform="matrix(0.84 0 0 0.84 17 18.4)" />
        <path d="M85 191L135 191L193 227L197 260L187 257L190 277L116 223L158 261L165 294Q166 299 162 295C138 268 102 245 69 252Q66 253 69 249L91 224L72 230Q69 231 71 228L84 206Z" fill={`url(#${id}-neck)`} transform="matrix(0.84 0 0 0.84 17 18.4)" />
        <path d="M82 164C93 144 111 132 133 129C151 126 166 131 180 142L169 151L191 140Q194 138 195 142C201 162 203 185 208 207Q209 212 205 208L190 195C177 185 156 180 134 175C146 193 162 209 180 219L190 277L116 223L91 224L72 230Q69 231 71 228L84 206C79 190 79 177 82 164Z" fill={`url(#${id}-shell)`} transform="matrix(0.84 0 0 0.84 17 18.4)" />
        <path d="M135 175C155 179 173 185 189 194L201 223Q202 225 199 226L193 227L197 257Q198 261 194 260L186 257L180 219C159 205 146 194 135 175Z" fill={`url(#${id}-neck)`} transform="matrix(0.84 0 0 0.84 17 18.4)" />
        <path d="M146 181C157 197 171 207 182 213L190 272Q191 278 187 275L116 223C129 217 138 205 146 181Z" fill={`url(#${id}-guard)`} transform="matrix(0.84 0 0 0.84 17 18.4)" />
        <path d="M146 181C157 196 169 206 183 212L190 271L185 261L179 216C167 210 155 196 146 181Z" fill={`url(#${id}-edge)`} transform="matrix(0.84 0 0 0.84 17 18.4)" />
      </svg>
    </span>
  );
}
