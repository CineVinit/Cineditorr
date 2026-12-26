import { ZipEntry } from '../utils/zip';

export interface DesktopSourceFile extends ZipEntry {
  category: 'Build' | 'Core' | 'Media' | 'Timeline' | 'UI' | 'Docs' | 'CI';
  summary: string;
}

export const DESKTOP_SOURCE_FILES: DesktopSourceFile[] = [
  {
    path: 'CMakeLists.txt',
    category: 'Build',
    summary: 'CMake 3.21+ configuration for C++17, Qt 6 Widgets, and FFmpeg.',
    content: `cmake_minimum_required(VERSION 3.21)
project(CineEditor VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)
set(CMAKE_AUTORCC ON)

find_package(Qt6 REQUIRED COMPONENTS Widgets Core Gui)

# Optional FFmpeg libraries (set FFMPEG_DIR to your extracted FFmpeg dev folder)
option(CINEEDITOR_ENABLE_FFMPEG "Enable FFmpeg video decoding" ON)

set(SOURCES
    src/main.cpp
    src/core/Project.h
    src/core/Project.cpp
    src/media/MediaEngine.h
    src/media/MediaEngine.cpp
    src/timeline/TimelineWidget.h
    src/timeline/TimelineWidget.cpp
    src/ui/MainWindow.h
    src/ui/MainWindow.cpp
)

qt_add_executable(CineEditor \${SOURCES})
target_include_directories(CineEditor PRIVATE src)
target_link_libraries(CineEditor PRIVATE Qt6::Widgets Qt6::Core Qt6::Gui)

if(CINEEDITOR_ENABLE_FFMPEG AND DEFINED FFMPEG_DIR)
    message(STATUS "Configuring FFmpeg from: \${FFMPEG_DIR}")
    target_include_directories(CineEditor PRIVATE "\${FFMPEG_DIR}/include")
    target_link_directories(CineEditor PRIVATE "\${FFMPEG_DIR}/lib")
    target_link_libraries(CineEditor PRIVATE avformat avcodec avutil swscale)
    target_compile_definitions(CineEditor PRIVATE HAVE_FFMPEG=1)
else()
    message(WARNING "FFmpeg not configured. Building with image preview only until -DFFMPEG_DIR=... is passed.")
endif()

if(WIN32)
    set_target_properties(CineEditor PROPERTIES WIN32_EXECUTABLE ON)
endif()
`,
  },
  {
    path: 'src/main.cpp',
    category: 'Core',
    summary: 'Application entry point applying the low-RAM dark Fusion theme.',
    content: `#include <QApplication>
#include <QPalette>
#include <QColor>
#include "ui/MainWindow.h"

static void applyDarkTheme(QApplication& app) {
    app.setStyle("Fusion");
    QPalette p;
    p.setColor(QPalette::Window, QColor(18, 21, 26));
    p.setColor(QPalette::WindowText, QColor(238, 240, 244));
    p.setColor(QPalette::Base, QColor(12, 14, 18));
    p.setColor(QPalette::AlternateBase, QColor(24, 28, 36));
    p.setColor(QPalette::Text, QColor(238, 240, 244));
    p.setColor(QPalette::Button, QColor(28, 33, 43));
    p.setColor(QPalette::ButtonText, QColor(230, 234, 242));
    p.setColor(QPalette::Highlight, QColor(14, 165, 233));
    p.setColor(QPalette::HighlightedText, QColor(8, 16, 24));
    app.setPalette(p);
}

int main(int argc, char* argv[]) {
    QApplication app(argc, argv);
    app.setApplicationName("CineEditor");
    app.setApplicationVersion("0.1.0");
    applyDarkTheme(app);

    cine::MainWindow window;
    window.resize(1200, 720);
    window.show();

    return app.exec();
}
`,
  },
  {
    path: 'src/core/Project.h',
    category: 'Core',
    summary: 'Core v0.1 project, clip, and JSON serialization data model.',
    content: `#pragma once

#include <QString>
#include <QVector>

namespace cine {

struct Clip {
    QString id;
    QString name;
    QString filePath;
    double startTime = 0.0;      // Position on timeline (seconds)
    double inPoint = 0.0;        // Trim start inside source (seconds)
    double duration = 5.0;       // Visible duration on timeline (seconds)
    double sourceDuration = 5.0; // Total source length (seconds)
};

class Project {
public:
    QString name = "Untitled Project";
    int previewHeight = 360; // Low-RAM default for Celeron N3150 / 4 GB DDR3
    int targetFps = 25;
    QVector<Clip> clips;

    double totalDuration() const;
    bool saveToJson(const QString& path, QString* errorOut = nullptr) const;
    bool loadFromJson(const QString& path, QString* errorOut = nullptr);
};

} // namespace cine
`,
  },
  {
    path: 'src/core/Project.cpp',
    category: 'Core',
    summary: 'Readable JSON project save and load using Qt Core.',
    content: `#include "core/Project.h"

#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <algorithm>

namespace cine {

double Project::totalDuration() const {
    double maxEnd = 0.0;
    for (const auto& c : clips) {
        maxEnd = std::max(maxEnd, c.startTime + c.duration);
    }
    return maxEnd;
}

bool Project::saveToJson(const QString& path, QString* errorOut) const {
    QJsonObject root;
    root["formatVersion"] = "0.1";
    root["name"] = name;
    root["previewHeight"] = previewHeight;
    root["targetFps"] = targetFps;

    QJsonArray arr;
    for (const auto& c : clips) {
        QJsonObject obj;
        obj["id"] = c.id;
        obj["name"] = c.name;
        obj["filePath"] = c.filePath;
        obj["startTime"] = c.startTime;
        obj["inPoint"] = c.inPoint;
        obj["duration"] = c.duration;
        obj["sourceDuration"] = c.sourceDuration;
        arr.append(obj);
    }
    root["clips"] = arr;

    QFile file(path);
    if (!file.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        if (errorOut) *errorOut = "Could not open file for writing: " + file.errorString();
        return false;
    }

    const QJsonDocument doc(root);
    file.write(doc.toJson(QJsonDocument::Indented));
    return true;
}

bool Project::loadFromJson(const QString& path, QString* errorOut) {
    QFile file(path);
    if (!file.open(QIODevice::ReadOnly)) {
        if (errorOut) *errorOut = "Could not open project file: " + file.errorString();
        return false;
    }

    QJsonParseError parseErr;
    const QJsonDocument doc = QJsonDocument::fromJson(file.readAll(), &parseErr);
    if (parseErr.error != QJsonParseError::NoError || !doc.isObject()) {
        if (errorOut) *errorOut = "Invalid JSON project file: " + parseErr.errorString();
        return false;
    }

    const QJsonObject root = doc.object();
    name = root["name"].toString("Untitled Project");
    previewHeight = root["previewHeight"].toInt(360);
    targetFps = root["targetFps"].toInt(25);
    clips.clear();

    const QJsonArray arr = root["clips"].toArray();
    for (const auto& val : arr) {
        const QJsonObject obj = val.toObject();
        Clip c;
        c.id = obj["id"].toString();
        c.name = obj["name"].toString();
        c.filePath = obj["filePath"].toString();
        c.startTime = obj["startTime"].toDouble(0.0);
        c.inPoint = obj["inPoint"].toDouble(0.0);
        c.duration = std::max(0.2, obj["duration"].toDouble(5.0));
        c.sourceDuration = std::max(c.duration, obj["sourceDuration"].toDouble(c.duration));
        clips.append(c);
    }
    return true;
}

} // namespace cine
`,
  },
  {
    path: 'src/media/MediaEngine.h',
    category: 'Media',
    summary: 'Memory-conscious single-frame video/image decoder interface.',
    content: `#pragma once

#include <QImage>
#include <QString>

namespace cine {

struct MediaInfo {
    bool valid = false;
    double durationSeconds = 0.0;
    int width = 0;
    int height = 0;
    QString errorMessage;
};

class MediaEngine {
public:
    MediaEngine() = default;
    ~MediaEngine();

    bool open(const QString& filePath, MediaInfo* infoOut = nullptr);
    void close();
    QImage decodeFrameAt(double seconds, int maxHeight = 360);
    bool isOpen() const { return m_isOpen; }
    QString currentPath() const { return m_filePath; }

private:
    bool m_isOpen = false;
    QString m_filePath;
    bool m_isImage = false;
    QImage m_cachedImage;

#ifdef HAVE_FFMPEG
    struct FFmpegState;
    FFmpegState* m_ff = nullptr;
#endif
};

} // namespace cine
`,
  },
  {
    path: 'src/media/MediaEngine.cpp',
    category: 'Media',
    summary: 'FFmpeg avformat/avcodec/swscale decoder capped to 360p/480p for 4 GB RAM.',
    content: `#include "media/MediaEngine.h"

#include <QFileInfo>
#include <QImageReader>
#include <algorithm>

#ifdef HAVE_FFMPEG
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/imgutils.h>
#include <libswscale/swscale.h>
}
#endif

namespace cine {

#ifdef HAVE_FFMPEG
struct MediaEngine::FFmpegState {
    AVFormatContext* fmt = nullptr;
    AVCodecContext* codec = nullptr;
    SwsContext* sws = nullptr;
    AVFrame* frame = nullptr;
    AVPacket* packet = nullptr;
    int videoStreamIndex = -1;
};
#endif

MediaEngine::~MediaEngine() {
    close();
}

void MediaEngine::close() {
    m_isOpen = false;
    m_isImage = false;
    m_filePath.clear();
    m_cachedImage = QImage();

#ifdef HAVE_FFMPEG
    if (m_ff) {
        if (m_ff->sws) sws_freeContext(m_ff->sws);
        if (m_ff->packet) av_packet_free(&m_ff->packet);
        if (m_ff->frame) av_frame_free(&m_ff->frame);
        if (m_ff->codec) avcodec_free_context(&m_ff->codec);
        if (m_ff->fmt) avformat_close_input(&m_ff->fmt);
        delete m_ff;
        m_ff = nullptr;
    }
#endif
}

bool MediaEngine::open(const QString& filePath, MediaInfo* infoOut) {
    close();
    const QFileInfo fi(filePath);
    if (!fi.exists()) {
        if (infoOut) infoOut->errorMessage = "File does not exist: " + filePath;
        return false;
    }

    const QString ext = fi.suffix().toLower();
    if (ext == "png" || ext == "jpg" || ext == "jpeg" || ext == "webp" || ext == "bmp") {
        QImageReader reader(filePath);
        reader.setAutoTransform(true);
        m_cachedImage = reader.read();
        if (m_cachedImage.isNull()) {
            if (infoOut) infoOut->errorMessage = "Failed to load image: " + reader.errorString();
            return false;
        }
        m_isImage = true;
        m_isOpen = true;
        m_filePath = filePath;
        if (infoOut) {
            infoOut->valid = true;
            infoOut->durationSeconds = 5.0;
            infoOut->width = m_cachedImage.width();
            infoOut->height = m_cachedImage.height();
        }
        return true;
    }

#ifdef HAVE_FFMPEG
    m_ff = new FFmpegState();
    const QByteArray utf8 = filePath.toUtf8();
    if (avformat_open_input(&m_ff->fmt, utf8.constData(), nullptr, nullptr) < 0) {
        if (infoOut) infoOut->errorMessage = "FFmpeg could not open media file.";
        close();
        return false;
    }
    if (avformat_find_stream_info(m_ff->fmt, nullptr) < 0) {
        if (infoOut) infoOut->errorMessage = "Could not inspect media streams.";
        close();
        return false;
    }

    m_ff->videoStreamIndex = av_find_best_stream(m_ff->fmt, AVMEDIA_TYPE_VIDEO, -1, -1, nullptr, 0);
    if (m_ff->videoStreamIndex < 0) {
        if (infoOut) infoOut->errorMessage = "No video stream found in this file.";
        close();
        return false;
    }

    AVStream* st = m_ff->fmt->streams[m_ff->videoStreamIndex];
    const AVCodec* decoder = avcodec_find_decoder(st->codecpar->codec_id);
    if (!decoder) {
        if (infoOut) infoOut->errorMessage = "Unsupported video codec.";
        close();
        return false;
    }

    m_ff->codec = avcodec_alloc_context3(decoder);
    avcodec_parameters_to_context(m_ff->codec, st->codecpar);
    // Limit thread count to 2 for Intel Celeron N3150 (leaves headroom for UI & OS)
    m_ff->codec->thread_count = 2;

    if (avcodec_open2(m_ff->codec, decoder, nullptr) < 0) {
        if (infoOut) infoOut->errorMessage = "Could not open video decoder.";
        close();
        return false;
    }

    m_ff->frame = av_frame_alloc();
    m_ff->packet = av_packet_alloc();
    m_isOpen = true;
    m_filePath = filePath;

    if (infoOut) {
        infoOut->valid = true;
        infoOut->width = m_ff->codec->width;
        infoOut->height = m_ff->codec->height;
        infoOut->durationSeconds = (m_ff->fmt->duration > 0)
            ? static_cast<double>(m_ff->fmt->duration) / AV_TIME_BASE
            : 5.0;
    }
    return true;
#else
    if (infoOut) {
        infoOut->errorMessage = "Built without FFmpeg. Pass -DFFMPEG_DIR=... to enable video decoding.";
    }
    return false;
#endif
}

QImage MediaEngine::decodeFrameAt(double seconds, int maxHeight) {
    if (!m_isOpen) return QImage();

    if (m_isImage) {
        return m_cachedImage.height() > maxHeight
            ? m_cachedImage.scaledToHeight(maxHeight, Qt::SmoothTransformation)
            : m_cachedImage;
    }

#ifdef HAVE_FFMPEG
    if (!m_ff || !m_ff->fmt || !m_ff->codec) return QImage();

    AVStream* st = m_ff->fmt->streams[m_ff->videoStreamIndex];
    const int64_t targetTs = static_cast<int64_t>(std::max(0.0, seconds) / av_q2d(st->time_base));
    av_seek_frame(m_ff->fmt, m_ff->videoStreamIndex, targetTs, AVSEEK_FLAG_BACKWARD);
    avcodec_flush_buffers(m_ff->codec);

    while (av_read_frame(m_ff->fmt, m_ff->packet) >= 0) {
        if (m_ff->packet->stream_index == m_ff->videoStreamIndex) {
            if (avcodec_send_packet(m_ff->codec, m_ff->packet) == 0) {
                if (avcodec_receive_frame(m_ff->codec, m_ff->frame) == 0) {
                    const int srcW = m_ff->frame->width;
                    const int srcH = m_ff->frame->height;
                    const int dstH = std::min(srcH, std::max(120, maxHeight));
                    const int dstW = std::max(2, (srcW * dstH) / std::max(1, srcH));

                    m_ff->sws = sws_getCachedContext(
                        m_ff->sws, srcW, srcH,
                        static_cast<AVPixelFormat>(m_ff->frame->format),
                        dstW, dstH, AV_PIX_FMT_RGB24,
                        SWS_FAST_BILINEAR, nullptr, nullptr, nullptr);

                    QImage img(dstW, dstH, QImage::Format_RGB888);
                    uint8_t* dstData[4] = { img.bits(), nullptr, nullptr, nullptr };
                    int dstLinesize[4] = { static_cast<int>(img.bytesPerLine()), 0, 0, 0 };
                    sws_scale(m_ff->sws, m_ff->frame->data, m_ff->frame->linesize, 0, srcH, dstData, dstLinesize);

                    av_packet_unref(m_ff->packet);
                    return img;
                }
            }
        }
        av_packet_unref(m_ff->packet);
    }
#endif
    return QImage();
}

} // namespace cine
`,
  },
  {
    path: 'src/timeline/TimelineWidget.h',
    category: 'Timeline',
    summary: 'Lightweight custom QWidget timeline with playhead scrubbing and selection.',
    content: `#pragma once

#include <QWidget>
#include "core/Project.h"

namespace cine {

class TimelineWidget : public QWidget {
    Q_OBJECT

public:
    explicit TimelineWidget(QWidget* parent = nullptr);

    void setProject(Project* project);
    void setPlayhead(double seconds);
    int selectedClipIndex() const { return m_selectedIndex; }

signals:
    void playheadChanged(double seconds);
    void clipSelected(int index);

protected:
    void paintEvent(QPaintEvent* event) override;
    void mousePressEvent(QMouseEvent* event) override;
    void mouseMoveEvent(QMouseEvent* event) override;

private:
    double xToSeconds(int x) const;
    int secondsToX(double seconds) const;

    Project* m_project = nullptr;
    double m_playhead = 0.0;
    double m_pxPerSecond = 45.0;
    int m_selectedIndex = -1;
};

} // namespace cine
`,
  },
  {
    path: 'src/timeline/TimelineWidget.cpp',
    category: 'Timeline',
    summary: 'Direct QPainter timeline rendering — ultra-fast on Intel HD Graphics.',
    content: `#include "timeline/TimelineWidget.h"

#include <QMouseEvent>
#include <QPainter>
#include <algorithm>

namespace cine {

TimelineWidget::TimelineWidget(QWidget* parent) : QWidget(parent) {
    setMinimumHeight(140);
    setMouseTracking(false);
}

void TimelineWidget::setProject(Project* project) {
    m_project = project;
    update();
}

void TimelineWidget::setPlayhead(double seconds) {
    m_playhead = std::max(0.0, seconds);
    update();
}

double TimelineWidget::xToSeconds(int x) const {
    return std::max(0.0, static_cast<double>(x - 12) / m_pxPerSecond);
}

int TimelineWidget::secondsToX(double seconds) const {
    return 12 + static_cast<int>(seconds * m_pxPerSecond);
}

void TimelineWidget::paintEvent(QPaintEvent*) {
    QPainter p(this);
    p.fillRect(rect(), QColor(12, 14, 18));

    // Ruler
    p.fillRect(0, 0, width(), 28, QColor(20, 23, 30));
    p.setPen(QColor(124, 133, 150));
    const int maxSec = std::max(30, static_cast<int>(width() / m_pxPerSecond) + 2);
    for (int s = 0; s <= maxSec; s += 2) {
        const int x = secondsToX(s);
        p.drawLine(x, 20, x, 28);
        p.drawText(x + 3, 15, QString::number(s) + "s");
    }

    // Video track clips
    if (m_project) {
        for (int i = 0; i < m_project->clips.size(); ++i) {
            const Clip& c = m_project->clips[i];
            const int x = secondsToX(c.startTime);
            const int w = std::max(14, static_cast<int>(c.duration * m_pxPerSecond));
            QRect r(x, 42, w, 56);

            p.setBrush(i == m_selectedIndex ? QColor(34, 62, 102) : QColor(27, 43, 72));
            p.setPen(i == m_selectedIndex ? QColor(56, 189, 248) : QColor(59, 130, 246));
            p.drawRoundedRect(r, 5, 5);

            p.setPen(QColor(240, 244, 250));
            p.drawText(r.adjusted(8, 0, -8, 0), Qt::AlignVCenter | Qt::AlignLeft, c.name);
        }
    }

    // Playhead
    const int px = secondsToX(m_playhead);
    p.setPen(QPen(QColor(56, 189, 248), 2));
    p.drawLine(px, 0, px, height());
}

void TimelineWidget::mousePressEvent(QMouseEvent* event) {
    const double t = xToSeconds(event->pos().x());
    if (event->pos().y() >= 42 && event->pos().y() <= 98 && m_project) {
        m_selectedIndex = -1;
        for (int i = 0; i < m_project->clips.size(); ++i) {
            const Clip& c = m_project->clips[i];
            if (t >= c.startTime && t <= c.startTime + c.duration) {
                m_selectedIndex = i;
                emit clipSelected(i);
                break;
            }
        }
    }
    m_playhead = t;
    emit playheadChanged(t);
    update();
}

void TimelineWidget::mouseMoveEvent(QMouseEvent* event) {
    if (event->buttons() & Qt::LeftButton) {
        m_playhead = xToSeconds(event->pos().x());
        emit playheadChanged(m_playhead);
        update();
    }
}

} // namespace cine
`,
  },
  {
    path: 'src/ui/MainWindow.h',
    category: 'UI',
    summary: 'Main CineEditor v0.1 desktop window header.',
    content: `#pragma once

#include <QMainWindow>
#include <QLabel>
#include <QListWidget>
#include <QTimer>
#include "core/Project.h"
#include "media/MediaEngine.h"
#include "timeline/TimelineWidget.h"

namespace cine {

class MainWindow : public QMainWindow {
    Q_OBJECT

public:
    explicit MainWindow(QWidget* parent = nullptr);

private slots:
    void importMedia();
    void saveProject();
    void openProject();
    void togglePlay();
    void trimStartAtPlayhead();
    void trimEndAtPlayhead();
    void onPlayheadChanged(double seconds);
    void onTick();

private:
    void updatePreviewFrame(double seconds);

    Project m_project;
    MediaEngine m_media;
    QLabel* m_previewLabel = nullptr;
    QLabel* m_timeLabel = nullptr;
    QListWidget* m_mediaList = nullptr;
    TimelineWidget* m_timeline = nullptr;
    QTimer m_timer;
    double m_playhead = 0.0;
    bool m_playing = false;
};

} // namespace cine
`,
  },
  {
    path: 'src/ui/MainWindow.cpp',
    category: 'UI',
    summary: 'Main window wiring import, preview, timeline scrubbing, trimming, and JSON save/open.',
    content: `#include "ui/MainWindow.h"

#include <QFileDialog>
#include <QFileInfo>
#include <QHBoxLayout>
#include <QMessageBox>
#include <QPushButton>
#include <QSplitter>
#include <QToolBar>
#include <QUuid>
#include <QVBoxLayout>
#include <algorithm>

namespace cine {

MainWindow::MainWindow(QWidget* parent) : QMainWindow(parent) {
    setWindowTitle("CineEditor v0.1 — Lightweight Video Editor");

    auto* toolbar = addToolBar("Main");
    toolbar->setMovable(false);
    auto* importAct = toolbar->addAction("Import Media");
    auto* openAct = toolbar->addAction("Open Project");
    auto* saveAct = toolbar->addAction("Save Project");
    toolbar->addSeparator();
    auto* trimInAct = toolbar->addAction("Trim In");
    auto* trimOutAct = toolbar->addAction("Trim Out");

    connect(importAct, &QAction::triggered, this, &MainWindow::importMedia);
    connect(openAct, &QAction::triggered, this, &MainWindow::openProject);
    connect(saveAct, &QAction::triggered, this, &MainWindow::saveProject);
    connect(trimInAct, &QAction::triggered, this, &MainWindow::trimStartAtPlayhead);
    connect(trimOutAct, &QAction::triggered, this, &MainWindow::trimEndAtPlayhead);

    auto* central = new QWidget(this);
    auto* root = new QVBoxLayout(central);
    root->setContentsMargins(8, 8, 8, 8);
    root->setSpacing(8);

    auto* topSplit = new QSplitter(Qt::Horizontal, central);
    m_mediaList = new QListWidget(topSplit);
    m_mediaList->setMinimumWidth(240);

    auto* previewBox = new QWidget(topSplit);
    auto* previewLayout = new QVBoxLayout(previewBox);
    m_previewLabel = new QLabel("Import a video or image to start editing.", previewBox);
    m_previewLabel->setAlignment(Qt::AlignCenter);
    m_previewLabel->setStyleSheet("background: #000; border: 1px solid #262c38;");
    m_previewLabel->setMinimumSize(480, 270);

    auto* transport = new QHBoxLayout();
    auto* playBtn = new QPushButton("Play / Pause", previewBox);
    m_timeLabel = new QLabel("0.00s", previewBox);
    transport->addWidget(playBtn);
    transport->addWidget(m_timeLabel);
    transport->addStretch();

    previewLayout->addWidget(m_previewLabel, 1);
    previewLayout->addLayout(transport);

    topSplit->addWidget(m_mediaList);
    topSplit->addWidget(previewBox);
    topSplit->setStretchFactor(1, 1);

    m_timeline = new TimelineWidget(central);
    m_timeline->setProject(&m_project);

    root->addWidget(topSplit, 1);
    root->addWidget(m_timeline);
    setCentralWidget(central);

    connect(playBtn, &QPushButton::clicked, this, &MainWindow::togglePlay);
    connect(m_timeline, &TimelineWidget::playheadChanged, this, &MainWindow::onPlayheadChanged);
    connect(&m_timer, &QTimer::timeout, this, &MainWindow::onTick);
}

void MainWindow::importMedia() {
    const QString path = QFileDialog::getOpenFileName(
        this, "Import Video or Image", QString(),
        "Media Files (*.mp4 *.mkv *.mov *.webm *.avi *.png *.jpg *.jpeg *.webp)");
    if (path.isEmpty()) return;

    MediaInfo info;
    if (!m_media.open(path, &info)) {
        QMessageBox::warning(this, "Import Failed", info.errorMessage);
        return;
    }

    Clip c;
    c.id = QUuid::createUuid().toString(QUuid::WithoutBraces);
    c.name = QFileInfo(path).fileName();
    c.filePath = path;
    c.startTime = m_project.totalDuration();
    c.inPoint = 0.0;
    c.duration = std::max(0.5, info.durationSeconds);
    c.sourceDuration = c.duration;
    m_project.clips.append(c);

    m_mediaList->addItem(c.name);
    m_timeline->update();
    updatePreviewFrame(m_playhead);
}

void MainWindow::saveProject() {
    const QString path = QFileDialog::getSaveFileName(
        this, "Save CineEditor Project", "project.cineproj", "CineEditor Project (*.cineproj *.json)");
    if (path.isEmpty()) return;
    QString err;
    if (!m_project.saveToJson(path, &err)) {
        QMessageBox::warning(this, "Save Failed", err);
    }
}

void MainWindow::openProject() {
    const QString path = QFileDialog::getOpenFileName(
        this, "Open CineEditor Project", QString(), "CineEditor Project (*.cineproj *.json)");
    if (path.isEmpty()) return;
    QString err;
    if (!m_project.loadFromJson(path, &err)) {
        QMessageBox::warning(this, "Open Failed", err);
        return;
    }
    m_mediaList->clear();
    for (const auto& c : m_project.clips) m_mediaList->addItem(c.name);
    m_timeline->update();
    updatePreviewFrame(0.0);
}

void MainWindow::trimStartAtPlayhead() {
    const int idx = m_timeline->selectedClipIndex();
    if (idx < 0 || idx >= m_project.clips.size()) return;
    Clip& c = m_project.clips[idx];
    const double delta = m_playhead - c.startTime;
    if (delta > 0.1 && delta < c.duration - 0.2) {
        c.inPoint += delta;
        c.startTime = m_playhead;
        c.duration -= delta;
        m_timeline->update();
    }
}

void MainWindow::trimEndAtPlayhead() {
    const int idx = m_timeline->selectedClipIndex();
    if (idx < 0 || idx >= m_project.clips.size()) return;
    Clip& c = m_project.clips[idx];
    const double newDur = m_playhead - c.startTime;
    if (newDur >= 0.2 && newDur < c.duration) {
        c.duration = newDur;
        m_timeline->update();
    }
}

void MainWindow::togglePlay() {
    m_playing = !m_playing;
    if (m_playing) {
        const int intervalMs = std::max(25, 1000 / std::max(15, m_project.targetFps));
        m_timer.start(intervalMs);
    } else {
        m_timer.stop();
    }
}

void MainWindow::onPlayheadChanged(double seconds) {
    m_playhead = seconds;
    m_timeLabel->setText(QString::number(m_playhead, 'f', 2) + "s");
    updatePreviewFrame(seconds);
}

void MainWindow::onTick() {
    const double step = 1.0 / std::max(15, m_project.targetFps);
    m_playhead += step;
    if (m_playhead > m_project.totalDuration()) {
        m_playing = false;
        m_timer.stop();
        m_playhead = 0.0;
    }
    m_timeline->setPlayhead(m_playhead);
    m_timeLabel->setText(QString::number(m_playhead, 'f', 2) + "s");
    updatePreviewFrame(m_playhead);
}

void MainWindow::updatePreviewFrame(double seconds) {
    for (const auto& c : m_project.clips) {
        if (seconds >= c.startTime && seconds <= c.startTime + c.duration) {
            if (m_media.currentPath() != c.filePath) {
                m_media.open(c.filePath);
            }
            const double srcTime = c.inPoint + (seconds - c.startTime);
            const QImage frame = m_media.decodeFrameAt(srcTime, m_project.previewHeight);
            if (!frame.isNull()) {
                m_previewLabel->setPixmap(
                    QPixmap::fromImage(frame).scaled(
                        m_previewLabel->size(), Qt::KeepAspectRatio, Qt::FastTransformation));
                return;
            }
        }
    }
}

} // namespace cine
`,
  },
  {
    path: '.github/workflows/windows-build.yml',
    category: 'CI',
    summary: 'Automated Windows x64 MSVC + Qt 6 + FFmpeg build on GitHub Actions.',
    content: `name: Build CineEditor Windows v0.1

on:
  push:
    branches: [main]
    tags: ['v*']
  workflow_dispatch:

jobs:
  windows-build:
    runs-on: windows-latest
    steps:
      - name: Checkout source
        uses: actions/checkout@v4

      - name: Install Qt 6
        uses: jurplel/install-qt-action@v4
        with:
          version: '6.7.2'
          host: 'windows'
          target: 'desktop'
          arch: 'win64_msvc2019_64'

      - name: Download FFmpeg dev libraries (shared GPL)
        shell: pwsh
        run: |
          Invoke-WebRequest -Uri "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-full-shared.7z" -OutFile ffmpeg.7z
          7z x ffmpeg.7z -offmpeg_extract
          $dir = Get-ChildItem ffmpeg_extract -Directory | Select-Object -First 1
          Move-Item $dir.FullName ffmpeg_dev
          echo "FFMPEG_DIR=$PWD/ffmpeg_dev" >> $env:GITHUB_ENV

      - name: Configure CMake
        run: cmake -B build -G "Visual Studio 17 2022" -A x64 -DFFMPEG_DIR="\${{ env.FFMPEG_DIR }}"

      - name: Compile Release
        run: cmake --build build --config Release --parallel

      - name: Bundle Qt & FFmpeg DLLs
        shell: pwsh
        run: |
          New-Item -ItemType Directory -Force -Path dist/CineEditor
          Copy-Item build/Release/CineEditor.exe dist/CineEditor/
          Copy-Item ffmpeg_dev/bin/*.dll dist/CineEditor/
          windeployqt --release --no-translations dist/CineEditor/CineEditor.exe
          Compress-Archive -Path dist/CineEditor/* -DestinationPath CineEditor-v0.1-win64.zip

      - name: Upload Windows Build Artifact
        uses: actions/upload-artifact@v4
        with:
          name: CineEditor-v0.1-win64
          path: CineEditor-v0.1-win64.zip

      - name: Publish Release (on tags)
        if: startsWith(github.ref, 'refs/tags/')
        uses: softprops/action-gh-release@v2
        with:
          files: CineEditor-v0.1-win64.zip
`,
  },
  {
    path: 'README.md',
    category: 'Docs',
    summary: 'Beginner-friendly setup guide with exact copy-paste commands.',
    content: `# CineEditor (Version 0.1) — Lightweight Windows Video Editor

Designed specifically for low-end laptops such as:
- Intel Celeron N3150 (1.60 GHz, Quad-Core)
- 4 GB DDR3 RAM
- Intel HD Graphics (no dedicated GPU required)
- Windows 10 / 11 64-bit

## Why this build stays fast on 4 GB RAM
- Native C++17 + Qt 6 Widgets (no Electron or Chromium shell).
- FFmpeg decodes one frame at a time — never loads entire video files into RAM.
- Preview resolution defaults to 360p using fast bilinear scaling (\`SWS_FAST_BILINEAR\`).
- FFmpeg decoder threads are capped to 2 so Windows stays responsive.

## Easiest Way to Get a Windows .exe (No Compiler Needed on Your Laptop)
Because compiling Qt 6 + FFmpeg locally can consume 3–4 GB of RAM, use the included GitHub Actions workflow:

1. Create a free GitHub account at https://github.com.
2. Create a new public repository named \`CineEditor\`.
3. Extract this ZIP on your computer and upload all files (including \`.github/workflows/windows-build.yml\`).
4. Open the **Actions** tab in your GitHub repository.
5. Wait for **Build CineEditor Windows v0.1** to turn green (~4–6 minutes).
6. Download \`CineEditor-v0.1-win64.zip\`, extract it, and double-click \`CineEditor.exe\`.

## Honest Status Notice
These C++17/Qt6 files were authored as a clean Version 0.1 starting scaffold. They have **not** yet been compiled or tested on Windows in the web editor environment where this ZIP was generated. Follow the GitHub Actions log if any minor SDK version tweak is required.
`,
  },
  {
    path: 'TROUBLESHOOTING.md',
    category: 'Docs',
    summary: 'Common beginner build & runtime fixes for Windows 10/11.',
    content: `# Troubleshooting Guide

## "FFmpeg could not open media file"
- Confirm the video is not corrupted and plays in VLC or Windows Media Player.
- Check that \`avformat*.dll\`, \`avcodec*.dll\`, \`avutil*.dll\`, and \`swscale*.dll\` sit beside \`CineEditor.exe\`.

## "VCRUNTIME140_1.dll was not found"
- Install the Microsoft Visual C++ Redistributable (x64) from Microsoft's website.

## Video playback stutters on Celeron N3150
- Keep \`previewHeight\` at \`360\` inside your \`.cineproj\` JSON file.
- Close browser tabs while editing so at least 2 GB of free RAM remains available.
`,
  },
  {
    path: 'LICENSE',
    category: 'Docs',
    summary: 'MIT open-source license.',
    content: `MIT License

Copyright (c) 2026 CineEditor Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`,
  },
];
