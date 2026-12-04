# Harbour Homes partner portal (system `harbourHomes`)

A shared note on the landlord portal, for the blueprint assistant and for anyone grounding a blueprint that uses
this system. It is the fictional demo's: Harbour Homes, Northshire Council and every page here are made up. It
holds where things are and what they are called, never a case's values.

## Pages

- **Tenancies**: `…/demo/harbour/index.html`, every tenancy shared with the council, 25 a page
  (`index-2.html`, `index-3.html` and so on). A table with the columns *Tenancy reference*, *Tenant*,
  *Property*, *Monthly rent* and *Arrears*; each reference links to its tenancy.
- **A tenancy**: `…/demo/harbour/tenancy-HH-<5 digits>.html`, titled *Tenancy HH-<5 digits>*.

## Reaching a tenancy

- From Case Manager: the case page's *Rent account HH-… (Harbour Homes)* link. The case's *Landlord reference*
  is the same reference. Some cases have no reference yet: the case then says so instead of the link, and the
  tenancy is found by the tenant's name in *Tenancies*.
- Tenancy references start `HH-` and have five digits.

## On a tenancy page

- *Tenancy reference*, *Tenant* (one line, first name then last name), *Contact number*, *Property* (the address
  on one line), *Landlord*, *Tenancy start* (a date as 03/03/2025), *Tenancy type* and *Monthly rent*.
- *Arrears* is inside *Rent account balance*, which is closed when the page opens: open it to see the amount.
- *Payments received*: a table of *Date*, *Description* and *Amount*.
- A tenancy page shows no end date.
- The tenant's name, phone number or address may be spelled differently from Case Manager's: compare them, don't
  copy one over the other.
