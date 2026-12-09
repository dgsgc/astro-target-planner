// Reads and adds to the N.I.N.A. Target Scheduler plugin's database.
//
// Only ever adds: a new project (or targets in an existing one), its targets
// and their exposure plans, and an exposure template for a filter that has
// none. Nothing that's already there is changed or deleted. Every write is one
// transaction, and the caller backs the file up first (see Backup).
//
// Plain ADO.NET (System.Data.Common), so the same code runs in N.I.N.A. with
// System.Data.SQLite and in the tests with Microsoft.Data.Sqlite.

using System;
using System.Collections.Generic;
using System.Data.Common;
using System.Globalization;
using System.Linq;

namespace MosaicPlannerBridge {

    public class TsTemplate {
        public long Id { get; set; }
        public string Name { get; set; } = "";
        public string Filter { get; set; } = "";
        public double DefaultExposure { get; set; }
    }

    public class TsProject {
        public long Id { get; set; }
        public string Name { get; set; } = "";
        public bool IsMosaic { get; set; }
        public int State { get; set; }
        public int Targets { get; set; }
    }

    /// <summary>A project as the planner's import sees it: its targets, each with its exposure plans.</summary>
    public class ExportProject {
        public long Id { get; set; }
        public string Name { get; set; } = "";
        public string Description { get; set; } = "";
        /// <summary>Target Scheduler's project state: 0 draft, 1 active, 2 inactive, 3 closed.</summary>
        public int State { get; set; }
        public bool IsMosaic { get; set; }
        public double? MinimumAltitude { get; set; }
        public List<ExportTarget> Targets { get; set; } = new();
    }

    public class ExportTarget {
        public string Name { get; set; } = "";
        public bool Active { get; set; }
        /// <summary>Right ascension in degrees and declination, in the epoch below (the server turns them into J2000).</summary>
        public double Ra { get; set; }
        public double Dec { get; set; }
        public int EpochCode { get; set; }
        /// <summary>Position angle of the frame, degrees east of north.</summary>
        public double Rotation { get; set; }
        public List<ExportPlan> Plans { get; set; } = new();
    }

    public class ExportPlan {
        public string Filter { get; set; } = "";
        public double Exposure { get; set; }
        public int? Gain { get; set; }
        public int Bin { get; set; } = 1;
        public int Desired { get; set; }
        public int Acquired { get; set; }
        public int Accepted { get; set; }
        public bool Enabled { get; set; } = true;
    }

    public class AddTarget {
        public string Name { get; set; } = "";
        /// <summary>J2000 right ascension in degrees.</summary>
        public double Ra { get; set; }
        /// <summary>J2000 declination in degrees.</summary>
        public double Dec { get; set; }
        /// <summary>Position angle of the frame, degrees east of north (as N.I.N.A. shows after a plate solve).</summary>
        public double Rotation { get; set; }
    }

    public class AddExposure {
        /// <summary>Filter name as in the N.I.N.A. profile (L, R, G, B, Ha, SII, OIII...); empty for no filter.</summary>
        public string Filter { get; set; } = "";
        public double Exposure { get; set; }
        public int Count { get; set; }
    }

    public class AddRequest {
        public string ProfileId { get; set; } = "";
        /// <summary>Set by the Add page: the same send repeated gets the first result back instead of adding twice.</summary>
        public string? SendId { get; set; }
        /// <summary>Add to this existing project, or (when null) make a new one named ProjectName.</summary>
        public long? ProjectId { get; set; }
        public string ProjectName { get; set; } = "";
        public bool Mosaic { get; set; }
        public double? MinimumAltitude { get; set; }
        public string Description { get; set; } = "";
        public List<AddTarget> Targets { get; set; } = new();
        /// <summary>Exposure plans added to every target.</summary>
        public List<AddExposure> Exposures { get; set; } = new();
    }

    public class AddResult {
        public long ProjectId { get; set; }
        public string ProjectName { get; set; } = "";
        public bool NewProject { get; set; }
        public List<string> TargetNames { get; set; } = new();
        public List<string> NewTemplates { get; set; } = new();
        /// <summary>Filters that had more than one exposure template, and the one used ("Ha → Ha 300s").</summary>
        public List<string> TemplateChoices { get; set; } = new();
        public int ExposurePlans { get; set; }
    }

    public class TsException : Exception {
        public TsException(string message) : base(message) { }
    }

    public static class TsDatabase {
        /// <summary>Schema versions (PRAGMA user_version) this code has been checked against. 23 is Target Scheduler
        /// 5.9 to 5.11 (N.I.N.A. 3.2); 24 to 28 are the N.I.N.A. 3.3 builds (release/nightly-3.3), which only add
        /// columns with defaults: target.priority (-1, TS's own "Default" for a new target) and settings in
        /// profilepreference, a table this code never writes.</summary>
        public static readonly int[] KnownSchemaVersions = { 23, 24, 25, 26, 27, 28 };

        // Limits on what one send may contain. The planner stays far inside them; they stop a
        // hand-made request from writing nonsense.
        public const int MaxTargets = 500, MaxExposures = 50, MaxNameLength = 200, MaxDescriptionLength = 2000, MaxCount = 10000;
        public const double MaxExposureSeconds = 7200;

        // Target Scheduler's own defaults for a new project (Project.cs and the scoring rules, TS 5.9).
        const int StateActive = 1;
        const int PriorityNormal = 1;
        static readonly (string Name, double Weight)[] DefaultRuleWeights = {
            ("Meridian Flip Penalty", 0), ("Meridian Window Priority", 75), ("Mosaic Completion", 0),
            ("Percent Complete", 50), ("Project Priority", 50), ("Setting Soonest", 50),
            ("Smart Exposure Order", 0), ("Target Switch Penalty", 67),
        };

        public static int SchemaVersion(DbConnection db) => Convert.ToInt32(Scalar(db, null, "PRAGMA user_version"));

        public static void CheckSchema(DbConnection db) {
            int v = SchemaVersion(db);
            if (!KnownSchemaVersions.Contains(v)) {
                throw new TsException($"Target Scheduler's database is version {v}; this bridge knows version {string.Join(", ", KnownSchemaVersions)}. Update the Mosaic Planner Bridge plugin before sending.");
            }
        }

        public static List<TsProject> Projects(DbConnection db, string profileId, DbTransaction? tx = null) {
            var list = new List<TsProject>();
            using var cmd = Command(db, tx,
                "SELECT p.Id, p.name, p.isMosaic, p.state, (SELECT COUNT(*) FROM target t WHERE t.projectid = p.Id) " +
                "FROM project p WHERE p.profileId = @p ORDER BY p.name", ("@p", profileId));
            using var r = cmd.ExecuteReader();
            while (r.Read()) {
                list.Add(new TsProject {
                    Id = r.GetInt64(0), Name = r.GetString(1), IsMosaic = !r.IsDBNull(2) && r.GetInt64(2) != 0,
                    State = r.IsDBNull(3) ? 0 : (int)r.GetInt64(3), Targets = (int)r.GetInt64(4),
                });
            }
            return list;
        }

        /// <summary>Every project of the profile with its targets and exposure plans, for the planner's import. Only reads.</summary>
        public static List<ExportProject> Export(DbConnection db, string profileId) {
            var projects = new Dictionary<long, ExportProject>();
            var order = new List<ExportProject>();
            using (var cmd = Command(db, null,
                "SELECT Id, name, COALESCE(description, ''), COALESCE(state, 0), COALESCE(isMosaic, 0), minimumaltitude " +
                "FROM project WHERE profileId = @p ORDER BY name", ("@p", profileId))) {
                using var r = cmd.ExecuteReader();
                while (r.Read()) {
                    var p = new ExportProject {
                        Id = r.GetInt64(0), Name = r.GetString(1), Description = r.GetString(2), State = (int)r.GetInt64(3),
                        IsMosaic = r.GetInt64(4) != 0, MinimumAltitude = r.IsDBNull(5) ? null : Convert.ToDouble(r.GetValue(5), CultureInfo.InvariantCulture),
                    };
                    projects[p.Id] = p;
                    order.Add(p);
                }
            }
            var targets = new Dictionary<long, ExportTarget>();
            using (var cmd = Command(db, null,
                "SELECT t.Id, t.projectid, t.name, COALESCE(t.active, 1), t.ra, t.dec, COALESCE(t.epochcode, 2), COALESCE(t.rotation, 0) " +
                "FROM target t JOIN project p ON p.Id = t.projectid WHERE p.profileId = @p ORDER BY t.Id", ("@p", profileId))) {
                using var r = cmd.ExecuteReader();
                while (r.Read()) {
                    if (!projects.TryGetValue(r.GetInt64(1), out var p)) continue;
                    var t = new ExportTarget {
                        Name = r.GetString(2), Active = r.GetInt64(3) != 0,
                        // Target Scheduler keeps RA in hours.
                        Ra = Num(r, 4) * 15, Dec = Num(r, 5), EpochCode = (int)r.GetInt64(6), Rotation = Num(r, 7),
                    };
                    targets[r.GetInt64(0)] = t;
                    p.Targets.Add(t);
                }
            }
            // An exposure plan's exposure is -1 when it uses its template's default.
            using (var cmd = Command(db, null,
                "SELECT e.targetid, COALESCE(x.filtername, ''), CASE WHEN COALESCE(e.exposure, -1) > 0 THEN e.exposure ELSE COALESCE(x.defaultexposure, 60) END, " +
                "x.gain, COALESCE(x.bin, 1), COALESCE(e.desired, 0), COALESCE(e.acquired, 0), COALESCE(e.accepted, 0), COALESCE(e.enabled, 1) " +
                "FROM exposureplan e JOIN exposuretemplate x ON x.Id = e.exposureTemplateId WHERE e.profileId = @p ORDER BY e.Id", ("@p", profileId))) {
                using var r = cmd.ExecuteReader();
                while (r.Read()) {
                    if (!targets.TryGetValue(r.GetInt64(0), out var t)) continue;
                    int? gain = r.IsDBNull(3) ? null : (int)Math.Round(Num(r, 3));
                    t.Plans.Add(new ExportPlan {
                        Filter = r.GetString(1), Exposure = Num(r, 2), Gain = gain is < 0 ? null : gain, Bin = Math.Max(1, (int)r.GetInt64(4)),
                        Desired = (int)r.GetInt64(5), Acquired = (int)r.GetInt64(6), Accepted = (int)r.GetInt64(7), Enabled = r.GetInt64(8) != 0,
                    });
                }
            }
            return order;
        }

        static double Num(DbDataReader r, int i) => r.IsDBNull(i) ? 0 : Convert.ToDouble(r.GetValue(i), CultureInfo.InvariantCulture);

        public static List<TsTemplate> Templates(DbConnection db, string profileId, DbTransaction? tx = null) {
            var list = new List<TsTemplate>();
            using var cmd = Command(db, tx,
                "SELECT Id, name, filtername, COALESCE(defaultexposure, 60) FROM exposuretemplate WHERE profileId = @p ORDER BY Id", ("@p", profileId));
            using var r = cmd.ExecuteReader();
            while (r.Read()) {
                list.Add(new TsTemplate { Id = r.GetInt64(0), Name = r.GetString(1), Filter = r.GetString(2), DefaultExposure = r.GetDouble(3) });
            }
            return list;
        }

        /// <summary>Adds the request's targets and exposure plans in one transaction.</summary>
        /// <param name="epochCode">N.I.N.A.'s (int)Epoch.J2000.</param>
        public static AddResult Add(DbConnection db, AddRequest req, int epochCode, DateTime now) {
            if (string.IsNullOrWhiteSpace(req.ProfileId)) throw new TsException("No N.I.N.A. profile given.");
            if (req.Targets == null || req.Targets.Count == 0) throw new TsException("No targets to add.");
            if (req.Exposures == null || req.Exposures.Count == 0) throw new TsException("No exposures: add at least one Light line in the planner.");
            if (req.Targets.Count > MaxTargets) throw new TsException($"Too many targets in one send (at most {MaxTargets}).");
            if (req.Exposures.Count > MaxExposures) throw new TsException($"Too many exposure lines (at most {MaxExposures}).");
            if ((req.ProjectName ?? "").Length > MaxNameLength) throw new TsException($"The project name is too long (at most {MaxNameLength} characters).");
            if ((req.Description ?? "").Length > MaxDescriptionLength) throw new TsException($"The description is too long (at most {MaxDescriptionLength} characters).");
            if (req.MinimumAltitude is double alt && !double.IsFinite(alt)) throw new TsException("Bad minimum altitude.");
            foreach (var t in req.Targets) {
                if (t == null || string.IsNullOrWhiteSpace(t.Name)) throw new TsException("A target has no name.");
                if (t.Name.Length > MaxNameLength) throw new TsException($"A target name is too long (at most {MaxNameLength} characters).");
                if (!double.IsFinite(t.Ra) || !double.IsFinite(t.Rotation) || !(t.Dec >= -90 && t.Dec <= 90)) throw new TsException($"{t.Name}: bad coordinates.");
            }
            foreach (var e in req.Exposures) {
                if (e == null || !(e.Exposure > 0) || e.Count <= 0) throw new TsException("Each exposure needs a length and a count above zero.");
                if (!(e.Exposure <= MaxExposureSeconds) || e.Count > MaxCount) throw new TsException($"An exposure line is too long or has too many frames (at most {MaxExposureSeconds} s and {MaxCount} frames).");
                if ((e.Filter ?? "").Length > MaxNameLength) throw new TsException("A filter name is too long.");
            }
            CheckSchema(db);

            using var tx = db.BeginTransaction();
            var result = new AddResult();
            long unixNow = new DateTimeOffset(now).ToUnixTimeSeconds();

            // The project: an existing one of this profile, or a new one.
            if (req.ProjectId is long pid) {
                var row = Scalar(db, tx, "SELECT name FROM project WHERE Id = @id AND profileId = @p", ("@id", pid), ("@p", req.ProfileId));
                if (row == null) throw new TsException("That Target Scheduler project isn't in this profile any more.");
                result.ProjectId = pid;
                result.ProjectName = (string)row;
            } else {
                string name = string.IsNullOrWhiteSpace(req.ProjectName) ? req.Targets[0].Name : req.ProjectName.Trim();
                var taken = new HashSet<string>(Projects(db, req.ProfileId, tx).Select(p => p.Name), StringComparer.OrdinalIgnoreCase);
                name = Unique(name, taken);
                Exec(db, tx,
                    "INSERT INTO project (profileId, name, description, state, priority, createdate, activedate, minimumtime, minimumaltitude, " +
                    "usecustomhorizon, horizonoffset, meridianwindow, filterswitchfrequency, ditherevery, enablegrader, isMosaic, flatsHandling, " +
                    "maximumAltitude, smartexposureorder, guid) VALUES (@p, @n, @d, @s, @pr, @c, @a, 30, @min, 0, 0, 0, 0, 0, 1, @m, 0, 0, 0, @g)",
                    ("@p", req.ProfileId), ("@n", name), ("@d", req.Description ?? ""), ("@s", StateActive), ("@pr", PriorityNormal),
                    ("@c", unixNow), ("@a", unixNow), ("@min", Math.Max(0, Math.Min(89, req.MinimumAltitude ?? 0))),
                    ("@m", req.Mosaic ? 1 : 0), ("@g", Guid.NewGuid().ToString()));
                result.ProjectId = LastId(db, tx);
                result.ProjectName = name;
                result.NewProject = true;
                foreach (var (rule, weight) in DefaultRuleWeights) {
                    Exec(db, tx, "INSERT INTO ruleweight (name, weight, projectid) VALUES (@n, @w, @pid)",
                        ("@n", rule), ("@w", weight), ("@pid", result.ProjectId));
                }
            }

            // Exposure templates by filter: an existing one, or a new one named after the filter.
            // When a filter has several templates (say Ha at two gains), the one whose default
            // exposure is the line's exposure wins, then the oldest; the choice is reported.
            var templates = Templates(db, req.ProfileId, tx);
            var templateFor = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase);
            foreach (var e in req.Exposures) {
                string filter = (e.Filter ?? "").Trim();
                if (templateFor.ContainsKey(filter)) continue;
                var candidates = templates.Where(t => string.Equals(t.Filter, filter, StringComparison.OrdinalIgnoreCase)).ToList();
                var match = candidates.FirstOrDefault(t => Math.Abs(t.DefaultExposure - e.Exposure) < 0.001) ?? candidates.FirstOrDefault();
                if (match != null && candidates.Count > 1) result.TemplateChoices.Add($"{filter} → {match.Name}");
                if (match == null && filter.Length == 0 && templates.Count == 1) match = templates[0];
                if (match != null) { templateFor[filter] = match.Id; continue; }
                if (filter.Length == 0) {
                    throw new TsException("An exposure line has no filter, and Target Scheduler has no single template to use. Pick a filter in the planner, or make one exposure template in Target Scheduler.");
                }
                Exec(db, tx,
                    "INSERT INTO exposuretemplate (profileId, name, filtername, gain, offset, bin, readoutmode, twilightlevel, moonavoidanceenabled, " +
                    "moonavoidanceseparation, moonavoidancewidth, maximumhumidity, defaultexposure, moonrelaxscale, moonrelaxmaxaltitude, " +
                    "moonrelaxminaltitude, moondownenabled, ditherevery, minutesOffset, guid) " +
                    "VALUES (@p, @n, @f, -1, -1, 1, -1, 0, 0, 60, 7, 0, @e, 0, 5, -15, 0, -1, 0, @g)",
                    ("@p", req.ProfileId), ("@n", filter), ("@f", filter), ("@e", e.Exposure), ("@g", Guid.NewGuid().ToString()));
                templateFor[filter] = LastId(db, tx);
                result.NewTemplates.Add(filter);
            }

            // Targets (names kept unique within the project) and their exposure plans.
            var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var cmd = Command(db, tx, "SELECT name FROM target WHERE projectid = @pid", ("@pid", result.ProjectId)))
            using (var r = cmd.ExecuteReader()) {
                while (r.Read()) names.Add(r.GetString(0));
            }
            foreach (var t in req.Targets) {
                string name = Unique(t.Name.Trim(), names);
                names.Add(name);
                double ra = ((t.Ra % 360) + 360) % 360 / 15.0; // Target Scheduler keeps RA in hours
                double rot = ((t.Rotation % 360) + 360) % 360;
                Exec(db, tx,
                    "INSERT INTO target (name, active, ra, dec, epochcode, rotation, roi, projectid, guid) VALUES (@n, 1, @ra, @dec, @ep, @rot, 100, @pid, @g)",
                    ("@n", name), ("@ra", ra), ("@dec", t.Dec), ("@ep", epochCode), ("@rot", rot), ("@pid", result.ProjectId), ("@g", Guid.NewGuid().ToString()));
                long tid = LastId(db, tx);
                result.TargetNames.Add(name);
                foreach (var e in req.Exposures) {
                    Exec(db, tx,
                        "INSERT INTO exposureplan (profileId, exposure, desired, acquired, accepted, targetid, exposureTemplateId, enabled, guid) " +
                        "VALUES (@p, @e, @d, 0, 0, @tid, @tpl, 1, @g)",
                        ("@p", req.ProfileId), ("@e", e.Exposure), ("@d", e.Count), ("@tid", tid), ("@tpl", templateFor[(e.Filter ?? "").Trim()]), ("@g", Guid.NewGuid().ToString()));
                    result.ExposurePlans++;
                }
            }

            tx.Commit();
            return result;
        }

        /// <summary>A consistent copy of the database (works while Target Scheduler has it open).</summary>
        public static void Backup(DbConnection db, string path) {
            Exec(db, null, "VACUUM INTO @path", ("@path", path));
        }

        static string Unique(string name, ISet<string> taken) {
            if (!taken.Contains(name)) return name;
            for (int i = 2; ; i++) {
                string n = $"{name} ({i})";
                if (!taken.Contains(n)) return n;
            }
        }

        static DbCommand Command(DbConnection db, DbTransaction? tx, string sql, params (string Name, object? Value)[] args) {
            var cmd = db.CreateCommand();
            cmd.CommandText = sql;
            cmd.Transaction = tx;
            foreach (var (name, value) in args) {
                var p = cmd.CreateParameter();
                p.ParameterName = name;
                p.Value = value ?? DBNull.Value;
                cmd.Parameters.Add(p);
            }
            return cmd;
        }

        static void Exec(DbConnection db, DbTransaction? tx, string sql, params (string, object?)[] args) {
            using var cmd = Command(db, tx, sql, args);
            cmd.ExecuteNonQuery();
        }

        static object? Scalar(DbConnection db, DbTransaction? tx, string sql, params (string, object?)[] args) {
            using var cmd = Command(db, tx, sql, args);
            var v = cmd.ExecuteScalar();
            return v is DBNull ? null : v;
        }

        static long LastId(DbConnection db, DbTransaction tx) => Convert.ToInt64(Scalar(db, tx, "SELECT last_insert_rowid()"), CultureInfo.InvariantCulture);
    }
}
