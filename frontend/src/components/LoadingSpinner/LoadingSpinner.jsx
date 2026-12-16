const LoadingSpinner = ({ size = 'medium', text = 'Loading...' }) => {
  const sizeClasses = {
    small: 'w-5 h-5',
    medium: 'w-8 h-8',
    large: 'w-12 h-12'
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex flex-col items-center justify-center p-1"
    >
      <div
        aria-hidden="true"
        className={`${sizeClasses[size] || sizeClasses.medium} animate-spin rounded-full border-2 border-border border-t-primary mb-4`}
      />
      {text && (
        <p className="text-sm text-muted-foreground">
          {text}
        </p>
      )}
    </div>
  );
};

export default LoadingSpinner;