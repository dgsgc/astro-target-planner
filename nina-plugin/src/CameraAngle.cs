// The camera's angle on the sky (position angle, degrees east of north, as N.I.N.A. shows
// it after a plate solve), so the Add page can compare it with the plan's.
//
// - With a rotator connected: the rotator's sky position, which N.I.N.A. keeps in step
//   with plate solves. Nothing is solved.
// - Without one: N.I.N.A. doesn't keep a camera angle, so when asked the plugin solves the
//   newest light frame N.I.N.A. has shown (a sequence frame or a snapshot) with N.I.N.A.'s
//   own plate solver and the profile's plate-solve settings. Only the image in memory is
//   read; the mount, camera and rotator are never touched.

using NINA.Core.Model;
using NINA.Core.Utility;
using NINA.Equipment.Interfaces.Mediator;
using NINA.Image.Interfaces;
using NINA.PlateSolving;
using NINA.PlateSolving.Interfaces;
using NINA.Profile.Interfaces;
using NINA.WPF.Base.Interfaces.Mediator;
using System;
using System.Threading;
using System.Threading.Tasks;

namespace MosaicPlannerBridge {

    public class CameraAngle {
        readonly IProfileService profiles;
        readonly IRotatorMediator rotator;
        readonly IImagingMediator imaging;
        readonly IPlateSolverFactory solvers;
        readonly object frameLock = new();
        readonly SemaphoreSlim solving = new(1, 1);

        IImageData? frame;
        DateTime frameTime;
        // The last solve, by the time its frame arrived, so asking again for the same frame doesn't solve it
        // twice. Only the newest frame is held (N.I.N.A. holds it too), never an older one.
        DateTime? solvedFrameTime;
        object? lastSolve;

        public CameraAngle(IProfileService profiles, IRotatorMediator rotator, IImagingMediator imaging, IPlateSolverFactory solvers) {
            this.profiles = profiles;
            this.rotator = rotator;
            this.imaging = imaging;
            this.solvers = solvers;
            imaging.ImagePrepared += OnImagePrepared;
        }

        public void Detach() => imaging.ImagePrepared -= OnImagePrepared;

        void OnImagePrepared(object? sender, ImagePreparedEventArgs e) {
            try {
                var data = e.RenderedImage?.RawImageData;
                var type = data?.MetaData?.Image?.ImageType ?? "";
                // Light frames and snapshots only: flats and darks have no stars to solve.
                if (data == null || !(type.Equals("LIGHT", StringComparison.OrdinalIgnoreCase) || type.Equals("SNAPSHOT", StringComparison.OrdinalIgnoreCase))) return;
                lock (frameLock) {
                    frame = data;
                    frameTime = DateTime.Now;
                }
            } catch (Exception ex) {
                Logger.Warning($"Mosaic Planner Bridge: couldn't keep the latest frame: {ex.Message}");
            }
        }

        object? Rotator() {
            try {
                var info = rotator.GetInfo();
                if (info == null || !info.Connected) return null;
                return new { name = info.Name, angle = Math.Round(Norm(info.Position), 1) };
            } catch {
                return null;
            }
        }

        static double Norm(double a) => ((a % 360) + 360) % 360;

        /// <summary>What's known now, without solving: the rotator, and the newest frame that could be solved.</summary>
        public object Info() {
            DateTime? at;
            bool same;
            lock (frameLock) {
                at = frame == null ? null : frameTime;
                same = frame != null && solvedFrameTime == frameTime;
            }
            return new {
                ok = true,
                rotator = Rotator(),
                frame = at == null ? null : new { at = new DateTimeOffset(at.Value).ToUnixTimeSeconds() },
                solve = same ? lastSolve : null,
                solving = solving.CurrentCount == 0,
            };
        }

        /// <summary>Solves the newest light frame (unless it was solved already). One solve at a time.</summary>
        public async Task<object> Solve(CancellationToken token) {
            if (!await solving.WaitAsync(0, token)) throw new TsException("A solve is already running. Try again in a moment.");
            try {
                IImageData? data;
                DateTime at;
                lock (frameLock) { data = frame; at = frameTime; }
                if (data == null) throw new TsException("N.I.N.A. hasn't shown a light frame since it started. Take one (a short exposure in Imaging is enough), then try again.");
                if (solvedFrameTime == at && lastSolve != null) return lastSolve;

                var settings = profiles.ActiveProfile.PlateSolveSettings;
                var meta = data.MetaData;
                double focal = meta?.Telescope?.FocalLength is double f && f > 0 ? f : profiles.ActiveProfile.TelescopeSettings.FocalLength;
                if (!(focal > 0)) throw new TsException("N.I.N.A. doesn't know the telescope's focal length. Set it in Options → Equipment → Telescope.");
                double pixel = meta?.Camera?.PixelSize is double p && p > 0 ? p : profiles.ActiveProfile.CameraSettings.PixelSize;
                int binning = meta?.Camera?.BinX is int b && b > 0 ? b : 1;
                var parameter = new CaptureSolverParameter {
                    Attempts = 1,
                    Binning = binning,
                    BlindFailoverEnabled = settings.BlindFailoverEnabled,
                    // Where the frame was taken, as a hint; the blind solver is the fallback.
                    Coordinates = meta?.Telescope?.Coordinates ?? meta?.Target?.Coordinates,
                    DownSampleFactor = settings.DownSampleFactor,
                    FocalLength = focal,
                    MaxObjects = settings.MaxObjects,
                    Regions = settings.Regions,
                    SearchRadius = settings.SearchRadius,
                    PixelSize = pixel,
                };
                var solver = solvers.GetImageSolver(solvers.GetPlateSolver(settings), solvers.GetBlindSolver(settings));
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(token);
                limit.CancelAfter(TimeSpan.FromMinutes(2));
                PlateSolveResult result;
                try {
                    result = await solver.Solve(data, parameter, new Progress<ApplicationStatus>(), limit.Token);
                } catch (OperationCanceledException) when (!token.IsCancellationRequested) {
                    throw new TsException("The plate solve took more than 2 minutes, so it was stopped. Try solving the frame in N.I.N.A. to see why.");
                } catch (Exception e) when (e is not OperationCanceledException) {
                    // A solver that isn't set up (no ASTAP, say) says why; pass that on.
                    Logger.Warning($"Mosaic Planner Bridge: plate solve failed: {e}");
                    throw new TsException($"N.I.N.A.'s plate solver couldn't run: {e.Message} Check Options → Plate Solving.");
                }
                if (result == null || !result.Success) throw new TsException("N.I.N.A.'s plate solver couldn't solve the latest frame. Check it has stars, or solve one in N.I.N.A. to see why.");
                var c = result.Coordinates;
                var reply = new {
                    angle = Math.Round(Norm(result.PositionAngle), 1),
                    flipped = result.Flipped,
                    pixelScale = Math.Round(result.Pixscale, 3),
                    ra = c == null ? (double?)null : Math.Round(c.RADegrees, 5),
                    dec = c == null ? (double?)null : Math.Round(c.Dec, 5),
                    frameAt = new DateTimeOffset(at).ToUnixTimeSeconds(),
                    solvedAt = DateTimeOffset.Now.ToUnixTimeSeconds(),
                };
                Logger.Info($"Mosaic Planner Bridge: latest frame solved, position angle {reply.angle}°");
                lock (frameLock) { solvedFrameTime = at; lastSolve = reply; }
                return reply;
            } finally {
                solving.Release();
            }
        }
    }
}
