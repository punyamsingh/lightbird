import React from "react";
import { render, screen } from "@testing-library/react";
import { TorrentStats } from "../src/torrent-stats";
import { formatSpeed, toPercent } from "../src/torrent-format";

describe("TorrentStats", () => {
  it("shows peers, speed and the downloaded part", () => {
    const { container } = render(<TorrentStats numPeers={14} downloadSpeed={3565158} progress={0.426} />);
    expect(container).toHaveTextContent("14 peers3.4 MB/s42% downloaded");
    expect(screen.queryByText("Downloaded")).not.toBeInTheDocument();
  });

  it("writes one peer in the singular", () => {
    render(<TorrentStats numPeers={1} downloadSpeed={0} progress={0} />);
    expect(screen.getByText("peer")).toBeInTheDocument();
  });

  it("says only Downloaded once the file is complete", () => {
    const { container, rerender } = render(<TorrentStats numPeers={3} downloadSpeed={900} progress={0.9999} />);
    expect(container).toHaveTextContent("99%");
    rerender(<TorrentStats numPeers={3} downloadSpeed={900} progress={1} />);
    expect(container).toHaveTextContent(/^Downloaded$/);
  });

  it("is no live region and takes a class for its place", () => {
    const { container } = render(<TorrentStats numPeers={3} downloadSpeed={0} progress={0} className="absolute" />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass("lb-torrent-stats", "absolute");
  });
});

describe("formatSpeed", () => {
  it.each([
    [0, "0 KB/s"],
    [-5, "0 KB/s"],
    [NaN, "0 KB/s"],
    [Infinity, "0 KB/s"],
    [850 * 1024, "850 KB/s"],
    [1000 * 1024, "1.0 MB/s"],
    [3.4 * 1024 ** 2, "3.4 MB/s"],
    [2 * 1024 ** 3, "2.0 GB/s"],
  ])("formats %d bytes per second as %s", (bytes, text) => {
    expect(formatSpeed(bytes)).toBe(text);
  });
});

describe("toPercent", () => {
  it.each([[0, 0], [0.999, 99], [1, 100], [1.5, 100], [-1, 0], [NaN, 0]])("turns %d into %d", (part, percent) => {
    expect(toPercent(part)).toBe(percent);
  });
});
