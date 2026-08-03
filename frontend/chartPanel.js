/* global Chart */

export class ObjectiveChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.chart = null;
  }

  setHistory(history, objectiveLabel) {
    const points = history.map((f) => ({ x: f.iteration, y: f.objective_value }));

    if (this.chart) {
      this.chart.data.datasets[0].data = points;
      this.chart.data.datasets[0].label = objectiveLabel;
      this.chart.data.datasets[1].data = [points[0]];
      this.chart.options.scales.y.title.text = objectiveLabel;
      this.chart.update("none");
      return;
    }

    this.chart = new Chart(this.canvas.getContext("2d"), {
      type: "line",
      data: {
        datasets: [
          {
            label: objectiveLabel,
            data: points,
            borderColor: "#e8a33d",
            backgroundColor: "rgba(232,163,61,0.10)",
            borderWidth: 2,
            pointRadius: 0,
            fill: true,
            tension: 0.12,
            parsing: false,
          },
          {
            label: "current",
            data: [points[0]],
            borderColor: "#5ec8d8",
            backgroundColor: "#5ec8d8",
            pointRadius: 5,
            pointHoverRadius: 5,
            showLine: false,
            parsing: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "nearest", intersect: false },
        scales: {
          x: {
            type: "linear",
            title: { display: true, text: "Iteration", color: "#8a93a0", font: { family: "JetBrains Mono", size: 11 } },
            ticks: { color: "#8a93a0", font: { family: "JetBrains Mono", size: 10 } },
            grid: { color: "#22262e" },
          },
          y: {
            title: { display: true, text: objectiveLabel, color: "#8a93a0", font: { family: "JetBrains Mono", size: 11 } },
            ticks: { color: "#8a93a0", font: { family: "JetBrains Mono", size: 10 } },
            grid: { color: "#22262e" },
          },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "#1d222a",
            borderColor: "#3a4049",
            borderWidth: 1,
            titleFont: { family: "JetBrains Mono", size: 11 },
            bodyFont: { family: "JetBrains Mono", size: 11 },
          },
        },
      },
    });
  }

  setMarker(iteration, value) {
    if (!this.chart) return;
    this.chart.data.datasets[1].data = [{ x: iteration, y: value }];
    this.chart.update("none");
  }

  resize() {
    if (this.chart) this.chart.resize();
  }
}
