<script lang="ts">
  /**
   * The status of a sheet as a circle that fills: empty for a draft, half full once revised, full
   * when final. One ink in every state, so a list of sheets stays quiet and the state is told by the
   * shape and not by a colour. The name of the status stands beside it, or is its tooltip.
   */
  interface Props {
    status: 'draft' | 'revised' | 'final'
  }
  let { status }: Props = $props()
</script>

<span class="dot {status}" aria-hidden="true"></span>

<style>
  .dot {
    flex: none;
    width: 8px;
    height: 8px;
    border: 1.25px solid var(--color-label-secondary);
    border-radius: 50%;
  }
  .dot.revised {
    background: linear-gradient(90deg, var(--color-label-secondary) 50%, transparent 50%);
  }
  .dot.final {
    background: var(--color-label-secondary);
  }
</style>
