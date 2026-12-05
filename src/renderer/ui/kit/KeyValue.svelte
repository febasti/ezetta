<script lang="ts">
  /** One fact of a `KeyValues` list: its name, its value, and an optional quiet detail after it.
   * `hint` says what the fact means, as the tooltip of its name. */
  interface Props {
    label: string
    value: string
    detail?: string
    hint?: string
  }
  let { label, value, detail, hint }: Props = $props()
</script>

<dt title={hint}>{label}</dt>
<dd>
  {value}
  {#if detail}<span class="detail">{detail}</span>{/if}
</dd>

<style>
  dt {
    min-width: 0;
    color: var(--color-label-secondary);
  }
  dd {
    margin: 0;
    color: var(--color-label);
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }
  .detail {
    margin-left: var(--sp-4);
    color: var(--color-label-tertiary);
    font: var(--type-caption);
  }
</style>
