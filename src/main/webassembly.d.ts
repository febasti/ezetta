/** The part of WebAssembly that is used: Node's types leave it to those of a browser. */
declare namespace WebAssembly {
  interface Module {
    readonly __module: never
  }
  interface Instance {
    readonly exports: Record<string, unknown>
  }
  const Module: { imports(module: Module): { module: string; name: string; kind: string }[] }
  function compile(bytes: Uint8Array): Promise<Module>
  function instantiate(
    module: Module,
    imports: Record<string, Record<string, unknown>>,
  ): Promise<Instance>
}
