declare module '*.css?raw' {
  const text: string
  export default text
}

declare module 'virtual:haiku-icons' {
  const pictures: Record<string, string>
  export default pictures
}

declare module 'virtual:haiku-symbols' {
  const names: string[]
  export default names
}
