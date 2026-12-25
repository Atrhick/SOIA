/** "Proof I'm becoming": each week's last exercise has a title starting "Proof". Pure. */
export const isProofTitle = (title: string | null | undefined) => !!title && /^\s*proof\b/i.test(title)
