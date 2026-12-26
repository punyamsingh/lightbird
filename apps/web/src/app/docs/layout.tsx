export default function DocsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      {children}
    </div>
  );
}
