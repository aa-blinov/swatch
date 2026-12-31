import { Suspense, lazy, useState, type ComponentType } from "react";

/**
 * Отложенная загрузка без паузы: если код уже скачан через preload, компонент рисуется сразу.
 * Обычный React.lazy и тогда проходит через Suspense, а React держит его до 300 мс.
 */
export function lazyNow<P extends object>(load: () => Promise<ComponentType<P>>) {
  let ready: ComponentType<P> | null = null;
  const preload = () =>
    load().then((component) => {
      ready = component;
      return component;
    });
  const Later = lazy(() => preload().then((component) => ({ default: component })));

  function View(props: P) {
    // Выбор на всё время показа: смена на ходу сбросила бы введённое
    const [Component] = useState<ComponentType<P>>(() => ready ?? (Later as unknown as ComponentType<P>));
    return (
      <Suspense fallback={null}>
        <Component {...props} />
      </Suspense>
    );
  }
  return Object.assign(View, { preload });
}
