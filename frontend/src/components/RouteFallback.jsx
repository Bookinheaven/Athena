import React, { Component, Suspense, useState } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import LoadingSpinner from "@/components/LoadingSpinner/LoadingSpinner";
import { Button } from "@/components/ui/button";

export function RouteLoadingFallback({ label = "Loading view..." }) {
  return (
    <div className="flex-1 flex items-center justify-center min-h-[45vh] w-full bg-background text-foreground p-6">
      <LoadingSpinner size="medium" text={label} />
    </div>
  );
}

export class LazyRouteErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null });
    this.props.onRetry?.();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="flex-1 flex items-center justify-center min-h-[45vh] w-full bg-background text-foreground p-6"
        >
          <div className="max-w-sm w-full text-center space-y-4 p-6 rounded-2xl bg-card border border-border shadow-sm">
            <div className="w-11 h-11 rounded-xl bg-destructive/10 text-destructive flex items-center justify-center mx-auto">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-card-foreground">
                Failed to load this page
              </h2>
              <p className="text-xs text-muted-foreground">
                {this.state.error?.message || "A network or application update interrupted loading."}
              </p>
            </div>
            <div className="flex items-center justify-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={this.handleRetry}
                className="gap-1.5 rounded-xl"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Try Again
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => window.location.reload()}
                className="rounded-xl"
              >
                Reload App
              </Button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

/**
 * Wraps a dynamic import factory in a retryable React.lazy wrapper so
 * transient chunk-fetch failures can be retried cleanly without leaving the
 * user on a permanently blank page.
 */
export function lazyRoute(loader) {
  let LazyComponent = React.lazy(loader);

  return function LazyRouteWrapper(props) {
    const [, setRetryGeneration] = useState(0);

    const handleRetry = () => {
      LazyComponent = React.lazy(loader);
      setRetryGeneration((g) => g + 1);
    };

    return (
      <LazyRouteErrorBoundary onRetry={handleRetry}>
        <Suspense fallback={<RouteLoadingFallback />}>
          <LazyComponent {...props} />
        </Suspense>
      </LazyRouteErrorBoundary>
    );
  };
}
