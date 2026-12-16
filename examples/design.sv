interface stream_if;
  logic [7:0] data;
  logic valid;
  modport tx(output data, valid);
  modport rx(input data, valid);
endinterface

module source #(parameter W = 8) (input logic clk, input logic [W-1:0] din, output logic [W-1:0] dout);
  assign dout = din;
endmodule
module sink #(parameter W = 8) (input logic [W-1:0] data, output logic [W-1:0] result);
  assign result = data;
endmodule
module publisher(stream_if.tx link, input logic [7:0] data);
  assign link.data = data;
  assign link.valid = 1'b1;
endmodule
module subscriber(stream_if.rx link, output logic [7:0] value);
  assign value = link.data;
endmodule
module top #(parameter W = 8) (input logic clk, input logic [W-1:0] din, output logic [W-1:0] result, output logic [7:0] streamed);
  logic [W-1:0] shared_data, transformed;
  logic unused_signal;
  stream_if stream();
  source #(.W(W)) u_source(.clk, .din, .dout(shared_data));
  sink #(.W(W)) u_sink(.data(shared_data), .result(result));
  sink #(.W(W)) u_monitor(.data(shared_data), .result());
  always_comb begin
    transformed = shared_data ^ 8'hA5;
  end
  publisher u_publish(.link(stream), .data(transformed));
  subscriber u_subscribe(.link(stream), .value(streamed));
endmodule
