## Purpose
Implement a reusable JavaScript package for animating a line with an animated wavepacket pulse moving along it using SVG.

The package should be framework-independent. The core API should create and return a native `SVGSVGElement`, suitable for direct use in an Observable notebook, vanilla JavaScript, or embedding inside a React wrapper. React should not be a required dependency of the core package.

SVG DOM creation and manipulation is performed by the D3 package.
## Definition of Parameters
- The line has length $L$ and extends from $(x_1,y_1)$ to $(x_2,y_2)$. The coordinate $0 \le s \le L$ is measured along the line starting from $(x_1,y_1)$.
- The pulse width is a fraction $f$ of $L$ with $0 < f < 1$.
- The center of the pulse travels a distance $L(1 - f)$, covering $(f/2) L \le s \le (1-f/2)L$, over a time $\Delta t$, so has a group velocity $v_g = L(1-f)/\Delta t$.
-  The pulse maximum amplitude is $\alpha L$.
- The wave inside the pulse makes $N$ cycles over the pulse width $fL$ with $N$ > 0 (but not necessarily an integer).
- The wave inside the pulse has a phase velocity $v_p = r v_g$.
## Formulas
The normalized pulse equation is:
$$
z(\sigma, \tau) = E(\sigma) W(\sigma, \tau)
$$
where the envelope is:
$$
E(\sigma) = \frac{1}{2}\left( 1 + \cos(2\pi \sigma) \right)
$$
and the oscillating wave is:
$$
W(\sigma,\tau) = \sin(2\pi (N \sigma - \tau))
$$
with $|\sigma| < 1/2$ and $0 \le \tau$.
The spatial coordinate $\sigma$ is co-moving with the pulse and normalized to unit pulse length, so is related to the distance $s$ along the line by:
$$
\sigma(s, t) = \frac{s - f (L/2) - v_g t}{f L}
$$
which we can solve for $s$ as:
$$
s(\sigma, t) = v_g t + f L (\sigma + 1/2) \; .
$$
The normalized pulse is periodic in the temporal coordinate $\tau$, with a period of one, and has the symmetry:
$$
z(\sigma,1-\tau) = -z(-\sigma,\tau)
$$
so the range $0 \le \tau \le 1/2$ completely specifies the normalized pulse. The real time $t$ is related to $\tau$ via:
$$
\tau(t) = \frac{N |r-1|(1-f)}{f} \frac{t}{\Delta t}
$$
with $0 \le t \le \Delta t$. We can solve for $t$ obtaining:
$$
t(\tau) = \frac{f \tau}{N|r-1|(1-f)}\Delta t \; .
$$
The pulse transverse amplitude increases linearly from 0 to its maximum value $\alpha L$ during the initial $t_f$ and decreases linearly from $\alpha L$ to 0 during the final $t_f$:
$$
A(t) = \begin{cases}
\frac{t}{t_f} \alpha L & 0 \le t \le t_f \\
\alpha L & t_f < t < \Delta t - t_f \\
\frac{\Delta t - t}{t_f} \alpha L & \Delta t - t_f \le t \le \Delta t
\end{cases}
$$
where the fade time $t_f$ covers the motion of the pulse by half of its length:
$$
t_f = \frac{f L}{2 v_g} \; .
$$
The final pulse transverse displacement at position $0 \le s \le L$ and $0 \le t \le \Delta t$ is then:
$$
D(s,t) = A(t) z(\sigma(s,t), \tau(t))
$$
## SVG Elements
SVG elements are contained within a group that is rotated to align with the line from $(x_1,y_1)$ to $(x_2,y_2)$ so that, within the group, the local $x$ runs from 0 to $L$ and the local $y$ is transverse to the line:
```
<g transform="translate(x1, y1) rotate(theta)">
```
with
```
theta = Math.atan2(y2-y1,x2-x1) * 180/Math.PI
```

The SVG structure is fixed during the animation over time $t$ and consists of 3 elements:
- initial `<line>` from $(0,0)$ to $(s_-,0)$
- intermediate `<path>` with a fixed number of cubic Bezier splines, starting at $(s_-,0)$ and ending at $(s_+,0)$.
- final `<line>` from $(s_+,0)$ to $(L,0)$
where
$$
s_\pm = f (L/2) + v_g t \pm f (L/2)
$$
are the endpoints of the pulse at time $t$. Note that the initial line has length 0 when $t=0$ and the final line has length 0 when $t=\Delta t$.
## Precompute Strategy
The normalized pulse shape as a function of $|\sigma| < 1/2$ depends only on the value of the parameter $N$ and the normalized time $\tau$, and we only need to consider $0 \le \tau \le 1/2$ because of the symmetry given above.
The precompute phase takes the following inputs:
- Value of $N$
- Number of keyframes to use spanning $0 \le \tau \le 1/2$, including keyframes pinned at $\tau = 0$ and $\tau = 1/2$.
- Number of cubic Bezier splines used to approximate $z(\sigma,\tau_k)$ at each keyframe normalized time $\tau_k$.
- Dimensions of a 2D grid covering $|\sigma| \le 1/2$ and $0 \le \tau \le 1/2$ to use to calculate the mean-squared error between the interpolated approximation and the exact normalized pulse shape.
The interpolated approximation is computed using linear interpolation of the 4 cubic Bezier control points for each of the fixed number of Bezier splines.

The precomputation is performed by a standalone python script using uv to establish a python environment that includes numpy and scipy. The python script is located under a `tools/` folder in the repo and is called as part of the development workflow. The resulting JSON files are small enough to inline or bundle into the npm package.  The python script is excluded from the npm distribution.

Only a small list of pre-established values of $N$ are supported in the javascript API, but the documentation should clearly explain how to add new values.

Use this JSON schema for the precomputed results:
```
{
  "N": 3.5,
  "numKeyframes": 21,
  "numSplines": 8,
  "keyframes": [
    {
      "tau": 0.0,
      "splines": [
        [
          [-0.5, 0.0], 
          [-0.4, 0.1], 
          [-0.3, 0.2], 
          [-0.2, 0.0]
        ],
        [
          [-0.2, 0.0],
          [-0.1, -0.2],
          [0.1, 0.2],
          [0.2, 0.0]
        ]
        // ... total of 8 splines
      ]
    }
    // ... total of 21 keyframes representing tau from 0 to 0.5
  ]
}
```
The JS code that loads this JSON should throw a validation error at runtime if the actual parsed array lengths do not match `numKeyframes` or `numSplines`.
## Animation Strategy
After the initial 3 SVG elements have been created, updating to a specified time $t$ only involves making attribute changes. We assume $M$ sequential Bezier splines indexed by $k = 0,1,...,M-1$, each with 4 control points $P_{k,i} = (\sigma_{k,i}, z_{k,i})$.
- given $t$, calculate the corresponding pulse start and end points $s_\pm$ and the corresponding $\tau$ in the range $0\le \tau < 1$ (using the periodicity of one).
- locate the keyframes $k_1$ and $k_2$ that bracket $\tau$ to prepare for linear interpolation in Bezier control points
-  if $\tau \le 1/2$:
	- bracket $\tau$ with keyframes $k_1$ and $k_2$
	- use linear interpolation on all Bezier control points $P_i(\tau) = (1-u) P_{k_1,i} + u P_{k_2,i}$ with $u = (\tau - \tau_{k_1})/(\tau_{k_2} - \tau_{k_1})$
- if $\tau > 1/2$:
	- let $\tau_{sym} = 1 - \tau$ and bracket $\tau_{sym}$ with keyframes $k_1$ and $k_2$
	- use linear interpolation on all Bezier control points $P_i(\tau) = (1-u) P_{k_1,i} + u P_{k_2,i}$ with $u = (\tau_{sym} - \tau_{k_1})/(\tau_{k_2} - \tau_{k_1})$
	- apply the symmetry mapping to these interpolated control points:
		- reverse the order of the splines: $k' = M - 1 - k$
		- reverse and negate the control points within each spline: $P'_{k',i} = (-\sigma_{k,3-i},-z_{k,3-i})$
- convert x values of interpolated control points from $\sigma$ to $s$.
- convert y values of interpolated control points from $z$ to $A(t) z$ to apply fade in/out and transverse scaling.
- update the `<path>` attribute data to start (`M`) at $(s_-,0)$ then use the converted interpolated Bezier points.
- update initial `<line>` endpoint to $(s_-,0)$ and final `<line>` startpoint to $(s_+,0)$.
## Synchronized Line Groups
A group animates $n$ member lines that share one set of pulse parameters
$f, N, \alpha, r, \Delta t$ and one clock $t$, while each member $i$ keeps its
own endpoints $(x_{1,i},y_{1,i})$, $(x_{2,i},y_{2,i})$ and therefore its own
length $L_i$ and angle $\theta_i$.

### Scaling identity
For fixed dimensionless parameters $f, N, r, \Delta t, \alpha$, the displacement
$D(s,t;L)$ defined above scales exactly linearly with $L$ at fixed $t$:
$$
D(s,t;L) = L \cdot D(s/L,\,t;\,1) \; .
$$
This follows because $v_g$, the pulse width $fL$, and the amplitude $\alpha L$
are all proportional to $L$, while $\tau(t)$ does not depend on $L$ at all, and
$\sigma(s,t;L)$ depends on $s$ only through the ratio $s/L$. Consequently the
entire animated pose of a length-$L$ line at time $t$ is a uniform rescaling,
by $L$, of the pose of a unit-length ($L=1$) line at the same $t$.

### SVG elements
A group renders the animation once, for a line of unit length $L=1$, into a
hidden `<defs>` block using the same 3-element structure (initial `<line>`,
Bezier `<path>`, final `<line>`) as a single zipline. `<defs>` also holds a
second, static element: a straight unit line from $(0,0)$ to $(1,0)$.

Each member line $i$ is then a single `<use>` element referencing one of
these two definitions, positioned and scaled by a transform that is static
for the lifetime of the run:
```
<use href="#pulse-or-straight"
     transform="translate(x1_i, y1_i) rotate(theta_i) scale(L_i)">
```
with `theta_i` computed as above from member $i$'s endpoints. Per the scaling
identity, this reproduces exactly the pose that an independent zipline of
length $L_i$ would render at the same $t$. Because the stroke must not scale
with $L_i$, the pulse and straight-line definitions use
`vector-effect="non-scaling-stroke"`.

A single update to the shared `<defs>` pulse (one interpolation, one `<path>`
`d` rewrite, two `<line>` endpoint rewrites) therefore animates every member
referencing it, independent of $n$.

### Masking
At the start of a playback run, each member line is independently assigned to
either animate (its `<use>` references the pulse definition) or remain static
(references the straight-line definition, so it displays as an ordinary
straight line for the whole run). The subset of animating lines is the mask
for that run; members outside the mask are visually indistinguishable from a
plain `<line>` and cost nothing extra to render.

### Playback direction
A group's clock $t$ may run forward, $0 \to \Delta t$, or backward,
$\Delta t \to 0$. Because $D(s,t)$ is already a complete function of $t$,
backward playback requires no new formula — it is the same pose function
sampled in decreasing order of $t$ — and makes the pulse appear to travel from
$(x_{2,i},y_{2,i})$ to $(x_{1,i},y_{1,i})$ for each masked member.
