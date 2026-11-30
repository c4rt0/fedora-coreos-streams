# Releasing Fedora CoreOS

## Prerequisites

- Access to the [fedora-coreos-pipeline namespace](https://jenkins-fedora-coreos-pipeline.apps.ocp.fedoraproject.org/) in the Fedora OpenShift instance

## Checklist

The steps for doing a release are in the tickets created in the
[coreos/fedora-coreos-streams](https://github.com/coreos/fedora-coreos-streams/)
repository. An overview of the process can be seen in
[this video](https://dustymabe.fedorapeople.org/videos/2021-10-04_FCOS-Release-Process.mp4).

Those issues are generally created at the end of the previous release. To
create the next set of release issues, run the **Create release issues**
workflow from the Actions tab.
Run it once for the intended release date and streams; the stable, testing
and next checklists all point to it, so the first executor to get there runs
it and the others find their issue already created.

Leave the date blank to use the Tuesday two weeks after the current release
week. Running it on Monday through Saturday of the same release week produces
the same date (UTC); on Sunday the next week starts. For anything else, such as
a weekly `next` release, enter the approximate release date explicitly.
The **stable**, **testing** and **next** checkboxes choose which issues to
create; all three are selected by default. For a release of a single stream,
select only that stream.
The **dry run** option is enabled by default and previews the selected issue
titles without creating anything; it does not need a confirmation. After
reviewing the preview, disable **dry run**, type `CREATE` as confirmation and
run it again to create the issues from their templates.

An issue counts as existing when its title is the expected one, optionally
followed by the version (for example
`stable: new release on 2026-12-15 (43.20261214.3.0)`). Existing issues are
skipped and listed in the summary, including closed ones: reopen a closed issue
or create a new one by hand if that is really what you want. Runs never overlap;
if you start another run while one is still waiting, GitHub keeps only the
newest waiting run.
If creating an issue fails, the run stops there, lists what was created, what
failed and what was not attempted, and does not retry; check the issue list
before running it again.

After starting a run, open the workflow run, then the **Create stable, testing,
and next issues** job and its **Create release issues** step. The run summary
shows the selected mode, release date, and planned issue titles. A dry run looks
like this:

```
Release issues
- Mode: dry run
- Release date: 2026-09-29
- Streams: stable, testing, next

Would create
- stable: new release on 2026-09-29
- testing: new release on 2026-09-29
- next: new release on 2026-09-29
```

<details>
<summary>Manual alternative</summary>

If the workflow is unavailable, create the issues individually using these
links:

- [stable](https://github.com/coreos/fedora-coreos-streams/issues/new?labels=kind/release,jira&title=stable:%20new%20release%20on%20YYYY-MM-DD&template=stable.md)
- [testing](https://github.com/coreos/fedora-coreos-streams/issues/new?labels=kind/release,jira&title=testing:%20new%20release%20on%20YYYY-MM-DD&template=testing.md)
- [next](https://github.com/coreos/fedora-coreos-streams/issues/new?labels=kind/release,jira&title=next:%20new%20release%20on%20YYYY-MM-DD&template=next.md)

</details>

## Pipeline failures & recovery

If a part of a pipeline run fails there may be options available that don't
require you to start from the very beginning.

- fedora-coreos-pipeline
    - if the top level pipeline fails you'll need to restart it likely
      with FORCE checked in the build parameters.
- multi-arch-pipeline
    - Assuming the top level pipeline passed you can start another multi-arch
      pipeline run with the exact same parameters as the original multi-arch
      pipeline run that was automatically kicked off by top level pipeline.
        - Open the failed job and look at the build parameters that were used.
        - Start a new job copy and pasting the exact build parameters.
- kola-{aws,gcp,openstack}
    - These jobs are just tests, that don't produce any artifacts.
    - If one of these jobs fail you can start a new job, but make
      sure to use the exact same build parameters as the original failed job.

## Release managers

FCOS release managers are not part of the normal release rotation but pay
attention to most releases and make sure they are progressing (PR reviews,
debugging issues). The current release managers are:

- Dusty Mabe
- Jonathan Lebon

## Release executors

Release executors perform scheduled biweekly releases. The current set of
release executors are (in alphabetical order, see below for the rotation):

- Adam Piasecki
- Michael Armijo
- Steven Presti

This list should be kept to three or four people so each executor performs
releases frequently.  If the list is any larger, it's too easy to lose
familiarity with the process.  When a new executor is added, the most
experienced release executor will typically move to the standby list below.

The build pipeline for releases will typically get started on Monday. Assuming
things go smoothly rollouts will start on Tuesday. If there are any conflicts
in the schedule we can easily swap a rotation with someone else.

## Standby release executors

Standby release executors perform any release outside of the normal biweekly
schedule. The current set of standby executors are (in alphabetical order,
see below for the rotation):

- Clément Verna
- Gursewak Singh
- Renata Ravanelli
- Timothée Ravier

Out-of-cycle releases are often scheduled on short notice, time-sensitive,
and/or require workarounds for bugs or infrastructure problems.  All standby
executors should be experienced release executors who are comfortable with
the release process.

## Current release schedule

See the schedule in <https://hackmd.io/WCA8XqAoRvafnja01JG_YA>.
